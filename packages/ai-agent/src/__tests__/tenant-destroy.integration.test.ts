// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Tenant destroy through the REAL tenant-lifecycle pipeline (request-destruction write handler,
// then the destruction sweep job on the stack's worker-lane runner): every ai-agent table of the
// target tenant is emptied, the control tenant keeps its rows.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { ATTACH_QN, createAiAgentAttachmentsFeature } from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { userSessionTable } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantFeature, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  createTenantLifecycleFeature,
  TenantLifecycleHandlers,
} from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { entityTableFromRegistry, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { createManualClock } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { aiAgentAttachmentEntity } from "../attachment-store.ts";
import { SET_PERMISSION_QN, TURN_STREAM_QN } from "../constants.ts";
import { aiAgentConversationEntity, aiAgentToolCallEntity, aiAgentTurnEntity } from "../entity.ts";
import { createAiAgentFeature } from "../feature.ts";
import { aiAgentPermissionEntity } from "../permission-entity.ts";
import {
  aiAgentAttachmentsTenantDataFeature,
  aiAgentTenantDataFeature,
} from "../tenant-data-feature.ts";

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

const SET_PROFILE = "compliance-profiles:write:set-profile";
const RUN_SWEEP_JOB_QN = "tenant-lifecycle:job:run-tenant-destruction";
const TENANT_ME_QN = "tenant:query:me";

const AGENT_ENTITIES = [
  ["ai-agent-turn", aiAgentTurnEntity],
  ["ai-agent-tool-call", aiAgentToolCallEntity],
  ["ai-agent-permission", aiAgentPermissionEntity],
  ["ai-agent-conversation", aiAgentConversationEntity],
  ["ai-agent-attachment", aiAgentAttachmentEntity],
] as const;

const PDF_BYTES = Buffer.from("%PDF-1.4\n%mock-fixture\n");

const clock = createManualClock(getTemporal().Now.instant());

let stack: TestStack;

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
      createJobsFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createFilesFeature(),
      createFileFoundationFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature(),
      createAiAgentAttachmentsFeature(),
      aiAgentTenantDataFeature,
      aiAgentAttachmentsTenantDataFeature,
      mockProviderFeature,
    ],
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [] },
    files: { storageProvider: createInMemoryFileProvider() },
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        clock,
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
  await unsafePushTables(stack.db, { configValuesTable, userSessionTable });
});

afterAll(async () => {
  await stack?.cleanup();
});

async function dispatcherFor(user: SessionUser) {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    return stack.app.request(String(url), {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    });
  }) as unknown as typeof fetch;
  return createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
}

async function streamTurn(user: SessionUser, prompt: string): Promise<void> {
  const dispatcher = await dispatcherFor(user);
  for await (const _turn of dispatcher.stream(TURN_STREAM_QN, {
    conversationId: randomUUID(),
    prompt,
    context: { workspaceId: "ws-1", locale: "en" },
  })) {
    // drained: the stream persists the turns as a side effect
  }
}

async function uploadPdf(user: SessionUser): Promise<string> {
  const token = await stack.jwt.sign(user);
  const formData = new FormData();
  formData.append(
    "file",
    new File([new Uint8Array(PDF_BYTES)], "report.pdf", { type: "application/pdf" }),
  );
  formData.append("entityType", "ai-agent-attachment");
  formData.append("fieldName", "file");
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string };
  return body.id;
}

async function seedTenantWithAgentData(
  name: string,
): Promise<{ tenantId: TenantId; admin: SessionUser }> {
  const tenant = await seedTenant(stack, { persist: true, name });
  const admin = (await tenant.addUser(["Admin"])).session;
  await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo" }, admin);
  const agentUser = tenant.admin.session;

  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    agentUser,
  );
  // Round 1 calls a query tool (writes a tool-call audit row), round 2 answers.
  mockProvider.scriptToolCall("tenant_me", {});
  mockProvider.script({
    text: "Done.",
    toolCalls: [],
    usage: { inputTokens: 5, outputTokens: 5 },
    stopReason: "end_turn",
  });
  await streamTurn(agentUser, "Who am I?");

  await stack.http.writeOk(
    SET_PERMISSION_QN,
    { handlerQn: TENANT_ME_QN, scope: "user", decision: "ask" },
    agentUser,
  );

  const attachmentId = randomUUID();
  const fileRefId = await uploadPdf(agentUser);
  await stack.http.writeOk(
    ATTACH_QN,
    { attachmentId, fileRefId, conversationId: randomUUID() },
    agentUser,
  );

  return { tenantId: tenant.id, admin };
}

async function rowCounts(tenantId: TenantId): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [entityName, entity] of AGENT_ENTITIES) {
    const rows = await selectMany(
      stack.db,
      entityTableFromRegistry(stack.registry, entityName, entity),
      { tenantId },
    );
    counts[entityName] = rows.length;
  }
  return counts;
}

const PAST_GRACE_PERIOD = { hours: 90 * 24 } as const;

async function tenantStatus(tenantId: TenantId): Promise<string | undefined> {
  const rows = await selectMany<{ status: string }>(stack.db, tenantTable, { id: tenantId });
  return rows[0]?.status;
}

describe("ai-agent tenant destroy: real pipeline", () => {
  test("erases every ai-agent table of the target tenant, leaves the control tenant's untouched", async () => {
    mockProvider.reset();
    const target = await seedTenantWithAgentData("agent-destroy-target");
    const control = await seedTenantWithAgentData("agent-destroy-control");

    const targetBefore = await rowCounts(target.tenantId);
    const controlBefore = await rowCounts(control.tenantId);
    for (const [table] of AGENT_ENTITIES) {
      expect(targetBefore[table]).toBeGreaterThan(0);
      expect(controlBefore[table]).toBeGreaterThan(0);
    }

    await stack.http.writeOk(TenantLifecycleHandlers.requestDestruction, {}, target.admin);
    expect(await tenantStatus(target.tenantId)).toBe("destroyRequested");

    clock.advance(PAST_GRACE_PERIOD);
    let status = await tenantStatus(target.tenantId);
    for (let i = 0; i < 20 && status !== "destroyed" && status !== "destroyFailed"; i++) {
      await stack.jobRunner?.dispatch(RUN_SWEEP_JOB_QN, {});
      await stack.drainJobs();
      status = await tenantStatus(target.tenantId);
    }
    expect(status).toBe("destroyed");

    const targetAfter = await rowCounts(target.tenantId);
    for (const [table] of AGENT_ENTITIES) expect(targetAfter[table]).toBe(0);
    expect(await rowCounts(control.tenantId)).toEqual(controlBefore);
    expect(await tenantStatus(control.tenantId)).toBe("active");
  });
});
