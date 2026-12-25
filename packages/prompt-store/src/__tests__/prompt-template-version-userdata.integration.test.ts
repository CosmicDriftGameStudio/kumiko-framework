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
  test("delete strategy hard-purges only the requesting admin's revisions", async () => {
    await edit(adminA, "delete-test:a", "prompt A");
    await edit(adminB, "delete-test:b", "prompt B");

    await promptTemplateVersionDeleteHook(ctx(adminA.id), "delete");

    const remaining = await selectMany<{ promptKey: string }>(stack.db, versionTable, {
      tenantId: adminA.tenantId,
    });
    expect(remaining.map((r) => r.promptKey)).toEqual(["delete-test:b"]);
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

// With no tenant-level retention override, a delete request used to fall
// through to hardDelete (no entity-default configured), risking a
// hard-purge of the tenant's active prompt config on an Art. 17 erasure
// request. Proves the entity-default alone — no tenant preset, no tenant
// override — already resolves to blockDelete; the framework's own
// policyToStrategy mapping (blockDelete → "anonymize", covered by
// kumiko-framework's policy-to-strategy.test.ts) then routes it into the
// anonymize branch exercised by promptTemplateVersionDeleteHook above
// (author-link severed, content/note survive).
describe("prompt-template-version retention default", () => {
  test("resolves to blockDelete with no tenant preset or override", () => {
    const resolved = resolveRetentionPolicy({
      entityName: "prompt-template-version",
      entityDef: promptTemplateVersionEntity,
      tenantPreset: null,
      tenantOverride: null,
    });

    expect(resolved.source).toBe("entity-default");
    expect(resolved.policy?.strategy).toBe("blockDelete");
  });
});
