// appendPromptRevision against a real event store: revisions written by an
// admin through real HTTP edits must survive code-side seeding.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  aiFoundationFeature,
  createMockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import {
  appendPromptRevision,
  promptStoreFeature,
  promptTemplateVersionEntity,
  resolveActivePrompt,
} from "../index.ts";

const mockProviderFeature = defineFeature("test-llm-append", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "llmProvider",
    entity: "mock",
    ...singleModelPlugin(createMockProvider(), { model: "mock" }),
  });
});

const features = composeFeatures(
  [aiFoundationFeature, mockProviderFeature, promptStoreFeature] as unknown as Parameters<
    typeof composeFeatures
  >[0],
  { includeBundled: true },
);

type RevisionRow = {
  readonly revision: number;
  readonly content: string;
  readonly authorId: string | null;
  readonly providerId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly maxTokens: number | null;
};

let stack: TestStack;
let tenantAdmin: SessionUser;
const versionTable = buildEntityTable(promptTemplateVersionEntity);

beforeAll(async () => {
  stack = await setupAppTestStack(features, {
    includeBundled: false,
    extraContext: ({ registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      };
    },
  });
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    users: userTable,
    tenants: tenantTable,
    tenant_memberships: tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: versionTable,
  });
  const { id: adminUserId } = await seedUser(stack.db, {
    email: "append-admin@example.com",
    displayName: "Append Admin",
    emailVerified: true,
  });
  tenantAdmin = createTestUser({ id: adminUserId, roles: ["TenantAdmin"] });
  await seedTenantMembership(stack.db, {
    userId: adminUserId,
    tenantId: tenantAdmin.tenantId,
    roles: ["TenantAdmin"],
  });
});

afterAll(async () => {
  await stack?.cleanup();
});

// The projection is never wiped between tests: a revision's aggregate id derives from
// tenant/key/revision, so every test owns a key.
const uniqueKey = (name: string) => `append:${name}:${randomUUID()}`;

const ctxFor = (user: SessionUser) => ({
  db: createTenantDb({
    db: stack.db,
    tenantId: user.tenantId,
    mode: "system",
    reason: "test appends prompt revisions outside a dispatch",
  }),
  registry: stack.registry,
});

const rowsOf = (promptKey: string) =>
  selectMany<RevisionRow>(
    ctxFor(tenantAdmin).db,
    versionTable,
    { tenantId: tenantAdmin.tenantId, promptKey },
    { orderBy: { col: "revision", direction: "asc" } },
  );

describe("appendPromptRevision", () => {
  test("first revision is appended, resolvable and attributed to the caller", async () => {
    const key = uniqueKey("first");
    const result = await appendPromptRevision(ctxFor(tenantAdmin), tenantAdmin, {
      promptKey: key,
      content: "SEEDED",
      note: "seed",
    });

    expect(result).toMatchObject({ status: "appended", revision: 1 });
    const active = await resolveActivePrompt(ctxFor(tenantAdmin), tenantAdmin.tenantId, key, {
      fallback: "CODE DEFAULT",
    });
    expect(active).toBe("SEEDED");
    expect((await rowsOf(key))[0]?.authorId).toBe(tenantAdmin.id);
  });

  test("when=false against an admin revision skips and leaves the admin content active", async () => {
    const key = uniqueKey("skip");
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "ADMIN TEXT", note: "tuned" },
      tenantAdmin,
    );

    const result = await appendPromptRevision(ctxFor(tenantAdmin), tenantAdmin, {
      promptKey: key,
      content: "SEEDED",
      note: "seed",
      when: (active) => active?.note === "seed",
    });

    expect(result).toMatchObject({ status: "skipped", active: { revision: 1, note: "tuned" } });
    expect(await rowsOf(key)).toHaveLength(1);
    const active = await resolveActivePrompt(ctxFor(tenantAdmin), tenantAdmin.tenantId, key, {
      fallback: "CODE DEFAULT",
    });
    expect(active).toBe("ADMIN TEXT");
  });

  test("without when an active admin revision is kept and nothing is appended", async () => {
    const key = uniqueKey("default-skip");
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "ADMIN TEXT" },
      tenantAdmin,
    );

    const result = await appendPromptRevision(ctxFor(tenantAdmin), tenantAdmin, {
      promptKey: key,
      content: "SEEDED",
    });

    expect(result).toMatchObject({ status: "skipped", active: { revision: 1 } });
    expect(await rowsOf(key)).toHaveLength(1);
    const active = await resolveActivePrompt(ctxFor(tenantAdmin), tenantAdmin.tenantId, key, {
      fallback: "CODE DEFAULT",
    });
    expect(active).toBe("ADMIN TEXT");
  });

  test("an admin edit landing between when and the write is reported as conflict and stays active", async () => {
    const key = uniqueKey("conflict");

    const result = await appendPromptRevision(ctxFor(tenantAdmin), tenantAdmin, {
      promptKey: key,
      content: "SEEDED",
      when: async (active) => {
        expect(active).toBeUndefined();
        await stack.http.writeOk(
          "prompt-store:write:edit",
          { promptKey: key, content: "ADMIN TEXT" },
          tenantAdmin,
        );
        return true;
      },
    });

    expect(result).toMatchObject({ status: "conflict", revision: 1 });
    expect(await rowsOf(key)).toHaveLength(1);
    const active = await resolveActivePrompt(ctxFor(tenantAdmin), tenantAdmin.tenantId, key, {
      fallback: "CODE DEFAULT",
    });
    expect(active).toBe("ADMIN TEXT");
  });

  test("model settings of the active revision carry over to the new revision", async () => {
    const key = uniqueKey("settings");
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "ADMIN TEXT", providerId: "mock", model: "mock" },
      tenantAdmin,
    );

    const result = await appendPromptRevision(ctxFor(tenantAdmin), tenantAdmin, {
      promptKey: key,
      content: "UPDATED",
      when: () => true,
    });

    expect(result).toMatchObject({ status: "appended", revision: 2 });
    const [, appended] = await rowsOf(key);
    expect(appended).toMatchObject({ content: "UPDATED", providerId: "mock", model: "mock" });
  });

  test("a TenantDb of another tenant than the user throws", async () => {
    const otherTenantUser = createTestUser({
      id: tenantAdmin.id,
      tenantId: testTenantId(777),
      roles: ["TenantAdmin"],
    });

    await expect(
      appendPromptRevision(ctxFor(tenantAdmin), otherTenantUser, {
        promptKey: uniqueKey("mismatch"),
        content: "X",
      }),
    ).rejects.toThrow(/tenantId mismatch/);
  });
});
