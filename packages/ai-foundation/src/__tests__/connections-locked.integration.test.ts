// Connections of a locked foundation (tenantConfigurable: false): only a SystemAdmin changes them,
// and that includes refreshing a model listing, which fetches with the connection's own key.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createAiFoundationFeature } from "../feature.ts";
import {
  createMeteredProviderFeature,
  PLATFORM_ANTHROPIC,
  PLATFORM_ANTHROPIC_KEY_QN,
  PLATFORM_KEY,
  TENANT_KEY,
} from "./metering-test-fixtures.ts";

const REFRESH = "ai-foundation:write:refresh-models";
const CREATE = "ai-foundation:write:ai-connection:create";

let stack: TestStack;
const systemAdmin = TestUsers.systemAdmin;
const tenantAdmin = createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["TenantAdmin"] });

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature({ tenantConfigurable: false }),
      createMeteredProviderFeature(["listed-model"]),
    ],
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: PLATFORM_ANTHROPIC_KEY_QN, value: PLATFORM_KEY, scope: "system" },
    systemAdmin,
  );
});

afterAll(async () => {
  await stack.cleanup();
});

describe("refresh-models in a locked foundation", () => {
  test("a TenantAdmin is rejected, for its tenant's connection and for a platform one", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "Set by the operator", kind: "anthropic", apiKey: TENANT_KEY },
      createTestUser({ id: 2, tenantId: testTenantId(1), roles: ["SystemAdmin"] }),
    );
    for (const connectionId of [created.id, PLATFORM_ANTHROPIC]) {
      const err = await stack.http.writeErr(REFRESH, { connectionId }, tenantAdmin);
      expect(err.httpStatus).toBe(403);
    }
  });

  test("a SystemAdmin may refresh a platform connection", async () => {
    const refreshed = await stack.http.writeOk<{ connectionId: string }>(
      REFRESH,
      { connectionId: PLATFORM_ANTHROPIC },
      systemAdmin,
    );
    expect(refreshed.connectionId).toBe(PLATFORM_ANTHROPIC);
  });
});

describe("create, update and delete in a locked foundation", () => {
  const operator = createTestUser({ id: 3, tenantId: testTenantId(1), roles: ["SystemAdmin"] });

  test("a TenantAdmin is rejected on all three, a SystemAdmin is not", async () => {
    const created = await stack.http.writeOk<{ id: string; data: { version: number } }>(
      CREATE,
      { name: "Locked", kind: "anthropic", apiKey: TENANT_KEY },
      operator,
    );
    const denied = [
      await stack.http.writeErr(
        CREATE,
        { name: "Mine", kind: "anthropic", apiKey: TENANT_KEY },
        tenantAdmin,
      ),
      await stack.http.writeErr(
        "ai-foundation:write:ai-connection:update",
        { id: created.id, version: created.data.version, changes: { name: "Renamed" } },
        tenantAdmin,
      ),
      await stack.http.writeErr(
        "ai-foundation:write:ai-connection:delete",
        { id: created.id },
        tenantAdmin,
      ),
    ];
    for (const err of denied) expect(err.httpStatus).toBe(403);
    await stack.http.writeOk(
      "ai-foundation:write:ai-connection:delete",
      { id: created.id },
      operator,
    );
  });
});

describe("the system actor and the SystemAdmin in a locked foundation", () => {
  const systemActor = createTestUser({ id: 4, tenantId: testTenantId(1), roles: [SYSTEM_ROLE] });
  const operator = createTestUser({ id: 5, tenantId: testTenantId(1), roles: ["SystemAdmin"] });

  test("the system actor creates a connection despite the lock and triggers no model fetch", async () => {
    const result = await stack.dispatcher.write(
      CREATE,
      { name: "Created by a job", kind: "anthropic", apiKey: TENANT_KEY },
      systemActor,
    );
    expect(result.isSuccess).toBe(true);
    if (!result.isSuccess) return;
    expect(result.data).toMatchObject({ data: { status: "unchecked" } });
  });

  test("a SystemAdmin refreshes the model listing of a tenant connection", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "Tenant connection", kind: "anthropic", apiKey: TENANT_KEY },
      operator,
    );
    const refreshed = await stack.http.writeOk<{
      connectionId: string;
      status: string;
      modelCount: number;
    }>(REFRESH, { connectionId: created.id }, operator);
    expect(refreshed).toMatchObject({ connectionId: created.id, status: "connected" });
    expect(refreshed.modelCount).toBe(1);
  });
});

describe("row actions in a locked foundation", () => {
  const operator = createTestUser({ id: 6, tenantId: testTenantId(1), roles: ["SystemAdmin"] });

  test("only a SystemAdmin is offered refresh and edit on the tenant's own connection", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "Row actions", kind: "anthropic", apiKey: TENANT_KEY },
      operator,
    );
    const rowFor = async (user: typeof operator) => {
      const { rows } = await stack.http.queryOk<{
        rows: { id: string; canRefresh: boolean; canEdit: boolean }[];
      }>("ai-foundation:query:list-connections", {}, user);
      return rows.find((row) => row.id === created.id);
    };
    expect(await rowFor(tenantAdmin)).toMatchObject({ canRefresh: false, canEdit: false });
    expect(await rowFor(operator)).toMatchObject({ canRefresh: true, canEdit: true });
  });

  test("a changed kind drops the model list of the old one", async () => {
    const systemActor = createTestUser({ id: 7, tenantId: testTenantId(1), roles: [SYSTEM_ROLE] });
    const created = await stack.http.writeOk<{ id: string; data: { version: number } }>(
      CREATE,
      { name: "Moved", kind: "anthropic", apiKey: TENANT_KEY },
      operator,
    );
    const rowOf = async () => {
      const { rows } = await stack.http.queryOk<{
        rows: {
          id: string;
          status: string;
          modelCount: number | null;
          modelsRefreshedAt: string | null;
        }[];
      }>("ai-foundation:query:list-connections", {}, operator);
      return rows.find((row) => row.id === created.id);
    };
    const before = await rowOf();
    expect(before?.status).toBe("connected");
    expect(before?.modelsRefreshedAt).not.toBeNull();

    // The save's own model refresh has bumped the row version since the create result.
    const { version } = await stack.http.queryOk<{ version: number }>(
      "ai-foundation:query:ai-connection:detail",
      { id: created.id },
      operator,
    );

    const updated = await stack.dispatcher.write(
      "ai-foundation:write:ai-connection:update",
      {
        id: created.id,
        version,
        changes: {
          kind: "openai-compatible",
          endpoint: "https://203.0.113.10/v1",
          apiKey: TENANT_KEY,
        },
      },
      systemActor,
    );
    expect(updated.isSuccess).toBe(true);
    expect(await rowOf()).toMatchObject({
      status: "unchecked",
      modelCount: null,
      modelsRefreshedAt: null,
    });
  });
});
