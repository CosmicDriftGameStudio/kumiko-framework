// prompt-template-version GDPR hooks (Art. 20 export / Art. 17 erasure) —
// per-user via authorId. Creates revisions through the real `edit`
// write-handler (so authorId is captured exactly as production does) and
// proves export/delete/anonymize only ever touch the calling admin's own
// revisions.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { resolveRetentionPolicy } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable, createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { UserDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { clearTables } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import {
  promptTemplateVersionDeleteHook,
  promptTemplateVersionExportHook,
} from "../hooks/prompt-template-version.userdata-hook.ts";
import { promptStoreFeature, promptTemplateVersionEntity } from "../index.ts";

const features = composeFeatures(
  [aiFoundationFeature, promptStoreFeature] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

let stack: TestStack;
const adminA = createTestUser({ id: 51, roles: ["TenantAdmin"] });
const adminB = createTestUser({ id: 52, roles: ["TenantAdmin"] });
const versionTable = buildEntityTable(promptTemplateVersionEntity);

beforeAll(async () => {
  stack = await setupAppTestStack(features, { includeBundled: false });
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    users: userTable,
    tenants: tenantTable,
    tenant_memberships: tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: versionTable,
  });
});

afterAll(async () => stack?.cleanup());

beforeEach(async () => {
  await clearTables(stack.db, [versionTable]);
});

async function edit(user: typeof adminA, promptKey: string, content: string): Promise<void> {
  await stack.http.writeOk("prompt-store:write:edit", { promptKey, content }, user);
}

const ctx = (userId: string): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId: adminA.tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId: adminA.tenantId,
  userId,
});

// Each promptKey must be unique ACROSS the whole file: beforeEach only
// clears the projection, not the underlying event-stream — reusing a key
// re-derives the same deterministic aggregate-id and the second `create`
// collides with the first as a real version_conflict.

describe("promptTemplateVersionExportHook", () => {
  test("returns only the calling admin's own revisions", async () => {
    await edit(adminA, "export-test:a", "prompt A");
    await edit(adminB, "export-test:b", "prompt B");

    const result = await promptTemplateVersionExportHook(ctx(adminA.id));
    expect(result?.entity).toBe("prompt-template-version");
    expect(result?.rows.length).toBe(1);
  });

  test("returns null when the admin has no revisions", async () => {
    expect(
      await promptTemplateVersionExportHook(ctx("99999999-9999-4999-8999-000000000000")),
    ).toBeNull();
  });
});

describe("promptTemplateVersionDeleteHook", () => {
  test("delete strategy keeps content + note and severs only the requesting admin's author link", async () => {
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "delete-test:a", content: "prompt A", note: "why A" },
      adminA,
    );
    await edit(adminB, "delete-test:b", "prompt B");

    await promptTemplateVersionDeleteHook(ctx(adminA.id), "delete");

    const rows = await selectMany<{
      promptKey: string;
      content: string;
      note: string | null;
      authorId: string | null;
    }>(stack.db, versionTable, { tenantId: adminA.tenantId }, { orderBy: { col: "promptKey" } });
    expect(rows.map((r) => [r.promptKey, r.content, r.note, r.authorId])).toEqual([
      ["delete-test:a", "prompt A", "why A", null],
      ["delete-test:b", "prompt B", null, adminB.id],
    ]);
  });

  test("anonymize strategy severs the author link but keeps content + note", async () => {
    await edit(adminA, "anonymize-test:a", "prompt A");

    await promptTemplateVersionDeleteHook(ctx(adminA.id), "anonymize");

    const rows = await selectMany<{ authorId: string | null; content: string }>(
      stack.db,
      versionTable,
      { tenantId: adminA.tenantId },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.authorId).toBeNull();
    expect(rows[0]?.content).toBe("prompt A");
  });
});

// A blockDelete default would park every tenant destruction on destroyHeld; an operator who needs
// the rows kept still sets it per tenant.
describe("prompt-template-version retention", () => {
  const resolveWith = (
    tenantOverride: Parameters<typeof resolveRetentionPolicy>[0]["tenantOverride"],
  ) =>
    resolveRetentionPolicy({
      entityName: "prompt-template-version",
      entityDef: promptTemplateVersionEntity,
      tenantPreset: null,
      tenantOverride,
    });

  test("has no default policy", () => {
    expect(resolveWith(null).source).toBe("none");
  });

  test("a tenant's blockDelete override still applies", () => {
    expect(resolveWith({ keepFor: "10y", strategy: "blockDelete" }).policy?.strategy).toBe(
      "blockDelete",
    );
  });
});
