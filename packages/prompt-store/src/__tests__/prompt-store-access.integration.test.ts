// `createPromptStoreFeature({ access })` against the real stack: the given rule admits its role to
// the prompt write and read paths, and the default admin roles no longer get in.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import {
  createPromptStoreFeature,
  PromptStoreHandlers,
  PromptStoreQueries,
  promptTemplateVersionEntity,
} from "../index.ts";

const systemAdmin = createTestUser({ id: 21, roles: ["SystemAdmin"] });
const tenantAdmin = createTestUser({ id: 22, roles: ["TenantAdmin"] });
const PROMPT_KEY = "access-probe:system";

let stack: TestStack;

beforeAll(async () => {
  const promptStore = createPromptStoreFeature({ access: { roles: ["SystemAdmin"] } });
  const features = composeFeatures([aiFoundationFeature, promptStore], { includeBundled: true });
  stack = await setupAppTestStack(features, { includeBundled: false });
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
  await stack.cleanup();
});

describe("prompt-store with a SystemAdmin-only access rule", () => {
  test("SystemAdmin edits a prompt and lists it", async () => {
    await stack.http.writeOk(
      PromptStoreHandlers.edit,
      { promptKey: PROMPT_KEY, content: "TUNED" },
      systemAdmin,
    );
    const keys = await stack.http.queryOk<{ readonly rows: readonly { promptKey: string }[] }>(
      PromptStoreQueries.keys,
      {},
      systemAdmin,
    );
    expect(keys.rows.map((row) => row.promptKey)).toContain(PROMPT_KEY);
  });

  test("TenantAdmin is denied on every write and read path, including the raw entity handlers", async () => {
    const editErr = await stack.http.writeErr(
      PromptStoreHandlers.edit,
      { promptKey: PROMPT_KEY, content: "HIJACKED" },
      tenantAdmin,
    );
    expect(editErr.httpStatus).toBe(403);
    const revertErr = await stack.http.writeErr(
      PromptStoreHandlers.revert,
      { promptKey: PROMPT_KEY, toRevision: 1 },
      tenantAdmin,
    );
    expect(revertErr.httpStatus).toBe(403);
    const keysErr = await stack.http.queryErr(PromptStoreQueries.keys, {}, tenantAdmin);
    expect(keysErr.httpStatus).toBe(403);
    const revisionsErr = await stack.http.queryErr(
      PromptStoreQueries.revisions,
      { promptKey: PROMPT_KEY },
      tenantAdmin,
    );
    expect(revisionsErr.httpStatus).toBe(403);
    const detailErr = await stack.http.queryErr(
      PromptStoreQueries.detail,
      { promptKey: PROMPT_KEY },
      tenantAdmin,
    );
    expect(detailErr.httpStatus).toBe(403);
    const entityListErr = await stack.http.queryErr(PromptStoreQueries.list, {}, tenantAdmin);
    expect(entityListErr.httpStatus).toBe(403);
    const entityDetailErr = await stack.http.queryErr(
      PromptStoreQueries.entityDetail,
      { id: "00000000-0000-4000-8000-000000000000" },
      tenantAdmin,
    );
    expect(entityDetailErr.httpStatus).toBe(403);
  });
});
