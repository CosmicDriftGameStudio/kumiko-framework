// Without the loopback opt-in a tenant cannot point an AI connection at a loopback or private
// address: the save is refused with 422 before anything is persisted. Real HTTP, no stand-ins
// for the rule itself.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { AI_CONNECTION_ENTITY, aiConnectionEntity } from "../connections/entities.ts";
import { createAiFoundationFeature } from "../feature.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { meteredProviderFeature, probeFeature, TENANT_KEY } from "./metering-test-fixtures.ts";

const CREATE = "ai-foundation:write:ai-connection:create";
const LIST = "ai-foundation:query:list-connections";
const UPDATE = "ai-foundation:write:ai-connection:update";
const DETAIL = "ai-foundation:query:ai-connection:detail";

let stack: TestStack;
const admin = createTestUser({ id: 1001, tenantId: testTenantId(1), roles: ["TenantAdmin"] });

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
      createAiFoundationFeature(),
      meteredProviderFeature,
      probeFeature,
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
});

afterAll(async () => {
  await stack.cleanup();
});

const legacyAdmin = createTestUser({ id: 1002, tenantId: testTenantId(2), roles: ["TenantAdmin"] });
const plainUser = createTestUser({ id: 1003, tenantId: testTenantId(3), roles: ["User"] });

// Rows from before the write-time checks existed: created through the event-store executor,
// since the handlers now refuse these values.
async function seedLegacyConnection(
  tenantId: SessionUser["tenantId"],
  fields: { readonly kind: string; readonly endpoint: string },
): Promise<string> {
  const executor = createEventStoreExecutor(
    entityTableFromRegistry(stack.registry, AI_CONNECTION_ENTITY, aiConnectionEntity),
    aiConnectionEntity,
    { entityName: AI_CONNECTION_ENTITY },
  );
  const result = await executor.create(
    { name: "Legacy", status: "unchecked", ...fields },
    createSystemUser(tenantId),
    createTenantDb({
      db: stack.db,
      tenantId,
      mode: "system",
      reason: "test seeds a legacy connection row that predates the endpoint checks",
    }),
  );
  if (!result.isSuccess) throw new Error(`legacy connection seed failed: ${result.error.code}`);
  return String(result.data.id);
}

async function updateAs(user: SessionUser, id: string, changes: Record<string, unknown>) {
  const current = await stack.http.queryOk<{ version: number } | null>(DETAIL, { id }, user);
  return { id, version: current?.version ?? 1, changes };
}

const reasonOf = (details: unknown) => z.looseObject({ reason: z.string() }).parse(details).reason;

describe("connection endpoint must be public", () => {
  test.each([
    "http://127.0.0.1:11434/v1",
    "http://localhost:11434/v1",
    "http://[::1]:11434/v1",
    "http://169.254.169.254/v1",
    "http://10.0.0.5/v1",
    "http://192.168.1.1/v1",
  ])("create with %s is refused and nothing is stored", async (endpoint) => {
    const err = await stack.http.writeErr(
      CREATE,
      { name: "Local", kind: "openai-compatible", endpoint, apiKey: TENANT_KEY },
      admin,
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.endpointNotPublic);
    const list = await stack.http.queryOk<{ rows: { origin: string }[] }>(LIST, {}, admin);
    expect(list.rows.filter((row) => row.origin === "tenant")).toEqual([]);
  });
});

describe("connections saved before the endpoint checks existed", () => {
  const PRIVATE = "http://10.0.0.5/v1";

  test("a rename keeps the stored private address and is accepted", async () => {
    const id = await seedLegacyConnection(legacyAdmin.tenantId, {
      kind: "openai-compatible",
      endpoint: PRIVATE,
    });
    await stack.http.writeOk(
      UPDATE,
      await updateAs(legacyAdmin, id, { name: "Renamed" }),
      legacyAdmin,
    );
    const list = await stack.http.queryOk<{
      rows: { id: string; name: string; endpoint: string }[];
    }>(LIST, {}, legacyAdmin);
    const row = list.rows.find((r) => r.id === id);
    expect(row?.name).toBe("Renamed");
    expect(row?.endpoint).toBe(PRIVATE);
  });

  test("a new private address on such a row is refused", async () => {
    const id = await seedLegacyConnection(legacyAdmin.tenantId, {
      kind: "openai-compatible",
      endpoint: PRIVATE,
    });
    const err = await stack.http.writeErr(
      UPDATE,
      await updateAs(legacyAdmin, id, { endpoint: "http://10.0.0.6/v1" }),
      legacyAdmin,
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.endpointNotPublic);
  });

  test("an anthropic row migrated with an address can still be renamed and keeps it", async () => {
    const id = await seedLegacyConnection(legacyAdmin.tenantId, {
      kind: "anthropic",
      endpoint: "https://proxy.example.com/v1",
    });
    await stack.http.writeOk(
      UPDATE,
      await updateAs(legacyAdmin, id, { name: "Renamed" }),
      legacyAdmin,
    );
    const list = await stack.http.queryOk<{
      rows: { id: string; name: string; endpoint: string }[];
    }>(LIST, {}, legacyAdmin);
    const row = list.rows.find((r) => r.id === id);
    expect(row?.name).toBe("Renamed");
    expect(row?.endpoint).toBe("https://proxy.example.com/v1");
  });

  test("a different address on an anthropic row is still refused", async () => {
    const id = await seedLegacyConnection(legacyAdmin.tenantId, {
      kind: "anthropic",
      endpoint: "https://proxy.example.com/v1",
    });
    const err = await stack.http.writeErr(
      UPDATE,
      await updateAs(legacyAdmin, id, { endpoint: "https://other.example.com/v1" }),
      legacyAdmin,
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.endpointNotAllowed);
  });

  test("a kind change re-checks the same private address", async () => {
    const id = await seedLegacyConnection(legacyAdmin.tenantId, {
      kind: "anthropic",
      endpoint: PRIVATE,
    });
    const err = await stack.http.writeErr(
      UPDATE,
      await updateAs(legacyAdmin, id, { kind: "openai-compatible", endpoint: PRIVATE }),
      legacyAdmin,
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.endpointNotPublic);
  });

  test("a stored address with credentials is listed and shown without them", async () => {
    await seedLegacyConnection(plainUser.tenantId, {
      kind: "openai-compatible",
      endpoint: "https://user:s3cret@api.example.com/v1",
    });
    const list = await stack.http.queryOk<{ rows: { origin: string; endpoint: string | null }[] }>(
      LIST,
      {},
      plainUser,
    );
    const tenantRows = list.rows.filter((row) => row.origin === "tenant");
    expect(tenantRows).toHaveLength(1);
    expect(tenantRows[0]?.endpoint).toBe("https://api.example.com/v1");
    expect(JSON.stringify(list)).not.toContain("s3cret");

    const options = await stack.http.queryOk(
      "ai-foundation:query:connection-options",
      { capability: "text" },
      createTestUser({ id: 1004, tenantId: plainUser.tenantId, roles: ["TenantAdmin"] }),
    );
    expect(JSON.stringify(options)).toContain("https://api.example.com/v1");
    expect(JSON.stringify(options)).not.toContain("s3cret");
  });
});
