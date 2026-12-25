// A code-owned prompt key registered via registerPromptTemplate is listed and
// opens in the editor as revision 0 before any tenant revision exists; the
// first save appends revision 1.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import {
  promptStoreFeature,
  promptTemplateVersionEntity,
  registerPromptTemplate,
} from "../index.ts";

const REGISTERED_KEY = "test-owner:system";
const UNREGISTERED_KEY = "test-owner:never-declared";
const FALLBACK = "CODE DEFAULT PROMPT";

const ownerFeature = defineFeature("test-prompt-owner", (r) => {
  r.requires({ features: ["prompt-store"] });
  registerPromptTemplate(r, REGISTERED_KEY, {
    fallback: FALLBACK,
    fallbackSettings: { model: "fallback-model", effort: "low" },
  });
});

const features = composeFeatures(
  [aiFoundationFeature, promptStoreFeature, ownerFeature] as unknown as Parameters<
    typeof composeFeatures
  >[0],
  { includeBundled: true },
);

type KeyRow = {
  readonly promptKey: string;
  readonly revision: number;
  readonly note: string | null;
  readonly authorLabel: string | null;
};
type Detail = {
  readonly promptKey: string;
  readonly content: string;
  readonly revision: number;
  readonly model: string | null;
  readonly effort: string | null;
  readonly providerId: string | null;
  readonly maxTokens: number | null;
  readonly revisionSummary: string;
  readonly authorLabel: string | null;
} | null;

let stack: TestStack;
const tenantAdmin = createTestUser({
  id: 1,
  tenantId: testTenantId(1),
  roles: ["TenantAdmin"],
});

beforeAll(async () => {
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
  await stack?.cleanup();
});

const detailOf = (promptKey: string) =>
  stack.http.queryOk<Detail>("prompt-store:query:detail", { promptKey }, tenantAdmin);

describe("prompt-store — registered code prompts", () => {
  test("keys lists a registered key that has no revision as revision 0", async () => {
    const { rows } = await stack.http.queryOk<{ rows: readonly KeyRow[] }>(
      "prompt-store:query:keys",
      {},
      tenantAdmin,
    );
    expect(rows.find((row) => row.promptKey === REGISTERED_KEY)).toEqual({
      promptKey: REGISTERED_KEY,
      revision: 0,
      note: null,
      authorLabel: null,
    });
  });

  test("detail opens a registered key with its code default, revision 0 and the fallback model settings", async () => {
    expect(await detailOf(REGISTERED_KEY)).toMatchObject({
      promptKey: REGISTERED_KEY,
      content: FALLBACK,
      revision: 0,
      model: "fallback-model",
      effort: "low",
      providerId: null,
      maxTokens: null,
      authorLabel: null,
      revisionSummary: "v0",
    });
  });

  test("the first edit appends revision 1 with the new content, and keys then lists that revision", async () => {
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: REGISTERED_KEY, content: "TENANT PROMPT" },
      tenantAdmin,
    );
    expect(await detailOf(REGISTERED_KEY)).toMatchObject({
      content: "TENANT PROMPT",
      revision: 1,
    });
    const { rows } = await stack.http.queryOk<{ rows: readonly KeyRow[] }>(
      "prompt-store:query:keys",
      {},
      tenantAdmin,
    );
    expect(rows.filter((row) => row.promptKey === REGISTERED_KEY)).toEqual([
      expect.objectContaining({ promptKey: REGISTERED_KEY, revision: 1 }),
    ]);
  });

  test("a key that is neither registered nor stored stays null", async () => {
    expect(await detailOf(UNREGISTERED_KEY)).toBeNull();
  });
});
