// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Full-stack DoD integration test — drives
// `ai-agent:write:set-permission` / `:approve-always` and the permission-
// filtered `ai-agent:stream:turn` catalog through the REAL HTTP + SSE surface
// (setupTestStack, createLiveDispatcher), never createTestDispatcher. Mirrors
// ai-agent.integration.test.ts's harness. A hand-built "permtest" feature
// stands in for a real consumer: one low-risk write handler (`widget:activate`)
// and one high-risk write handler (`widget:dangerous`).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentConsequence,
  type AgentTurn,
  type AgentTurnPayload,
  AI_AGENT_MODE_CONFIG_KEY,
  APPROVE_ALWAYS_QN,
  APPROVE_QN,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnAggregateId,
  aiAgentTurnEntity,
  createAiAgentFeature,
  PERMISSION_LIST_QN,
  SET_PERMISSION_QN,
  TOOL_CALL_LIST_QN,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  buildAgentManifest,
  buildToolCatalog,
  toolNameForQn,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  capCounterEntity,
  createCapCounterFeature,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import {
  createTenantFeature,
  tenantEntity,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSelectField,
  createTextField,
  defineFeature,
  type WriteHandlerFn,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  PromptStoreHandlers,
  PromptStoreQueries,
  promptStoreFeature,
  promptTemplateVersionEntity,
} from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  expectErrorIncludes,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiAgentEditFeature } from "../edit/index.ts";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";
import { sentActionNames } from "./sent-turns.ts";

// =============================================================================
// Test-target feature — "permtest": a `widget` entity with list/detail (from
// r.crud) plus two custom write handlers with different agent risk: the
// low-risk `widget:activate` and the high-risk `widget:dangerous`.
// =============================================================================

const PERMTEST_FEATURE = "permtest";

const widgetEntity = createEntity({
  name: "widget",
  table: "ai_agent_test_widgets",
  fields: {
    name: createTextField({
      required: true,
      searchable: true,
      filterable: true,
      personal: false,
      reason: "test_fixture",
    }),
    status: createSelectField({
      options: ["idle", "activated", "dangerous-done"] as const,
      filterable: true,
    }),
  },
});

const WIDGET_CREATE_QN = `${PERMTEST_FEATURE}:write:widget:create`;
const WIDGET_DETAIL_QN = `${PERMTEST_FEATURE}:query:widget:detail`;
const WIDGET_PING_QN = `${PERMTEST_FEATURE}:query:widget:ping`;
const WIDGET_ACTIVATE_RISK = "mid";
const WIDGET_ACTIVATE_QN = `${PERMTEST_FEATURE}:write:widget:activate`;
const WIDGET_DANGEROUS_QN = `${PERMTEST_FEATURE}:write:widget:dangerous`;
const WIDGET_ACTIVATE_TOOL_NAME = toolNameForQn(WIDGET_ACTIVATE_QN);
const WIDGET_AUDIT_PING_QN = `${PERMTEST_FEATURE}:query:widget:audit-ping`;
const WIDGET_AUDIT_PING_TOOL_NAME = toolNameForQn(WIDGET_AUDIT_PING_QN);
const WIDGET_PING_TOOL_NAME = toolNameForQn(WIDGET_PING_QN);
const WIDGET_PUBLISH_QN = `${PERMTEST_FEATURE}:write:widget:publish`;
const WIDGET_PUBLISH_TOOL_NAME = toolNameForQn(WIDGET_PUBLISH_QN);
let publishPreviewInvalid = false;
let publishNotesThrow = false;

const PUBLISH_CONSEQUENCE = {
  kinds: ["public"],
  text: "The widget becomes visible to everyone.",
  confirmLabel: "Publish widget",
} as const satisfies AgentConsequence;

const widgetActionSchema = z.object({ id: z.uuid(), version: z.number() });

function widgetUpdateHandler(
  status: "activated" | "dangerous-done",
): WriteHandlerFn<z.infer<typeof widgetActionSchema>> {
  return async (event, ctx) => {
    const table = entityTableFromRegistry(ctx.registry, "widget", widgetEntity);
    const exec = createEventStoreExecutor(table, widgetEntity, { entityName: "widget" });
    return exec.update(
      { id: event.payload.id, version: event.payload.version, changes: { status } },
      event.user,
      ctx.db,
    );
  };
}

let auditPingCalls = 0;

const permtestFeature = defineFeature(PERMTEST_FEATURE, (r) => {
  r.crud(widgetEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: true },
  });

  // The only User-reachable, agent-exposed handler in this fixture (agent
  // exposure is fail-closed on `description` — see resolveAgentExposure in
  // kumiko-framework/types/agent-exposure.ts). The r.crud-generated `detail`
  // verb has none here, so Case 8 needs a
  // hand-written low-risk query handler instead to drive set-permission as
  // a plain "User".
  r.queryHandler({
    name: "widget:ping",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "Health check ping.",
  });

  r.queryHandler({
    name: "widget:audit-ping",
    schema: z.object({}),
    handler: async () => {
      auditPingCalls += 1;
      return { ok: true };
    },
    access: { roles: ["TenantAdmin"] },
    description: "Audited ping, needs approval.",
    agent: { risk: "mid" },
  });

  r.writeHandler({
    name: "widget:activate",
    schema: widgetActionSchema,
    handler: widgetUpdateHandler("activated"),
    access: { roles: ["TenantAdmin"] },
    description: "Activate a widget by id.",
  });

  r.writeHandler({
    name: "widget:publish",
    schema: widgetActionSchema,
    handler: widgetUpdateHandler("activated"),
    access: { roles: ["TenantAdmin"] },
    description: "Publish a widget by id.",
  });

  r.writeHandler({
    name: "widget:dangerous",
    schema: widgetActionSchema,
    handler: widgetUpdateHandler("dangerous-done"),
    access: { roles: ["TenantAdmin"] },
    description: "Perform an irreversible dangerous action on a widget by id.",
    agent: { risk: "high" },
  });
});

// =============================================================================
// Mock LLM provider
// =============================================================================

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

// =============================================================================
// Stack setup — one factory, two stacks: the shared one below mounts
// `editEnabled: true` + `ai-agent-edit` together (Case 2 needs edit mode
// reachable; the addon boot-check refuses
// editEnabled without it). Case 5 and Case 7's rejection half need the
// opposite pairing (both off), so they get their own stack further down.
// =============================================================================

async function buildAgentTestStack(
  editEnabled: boolean,
  options: { readonly withPromptStore?: boolean } = {},
): Promise<TestStack> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  const initialKp = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  const providerRef = createMutableMasterKeyProvider(initialKp);

  const built = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      createAiAgentFeature({
        ...(editEnabled && { editEnabled: true }),
        resolveToolCallNotes: (_ctx, _user, call) => {
          if (publishNotesThrow && call.handlerQn === WIDGET_PUBLISH_QN) {
            throw new Error("notes backend down");
          }
          return call.handlerQn === WIDGET_PUBLISH_QN
            ? {
                consequence: PUBLISH_CONSEQUENCE,
                ...(publishPreviewInvalid && { preview: { rows: [] } }),
              }
            : undefined;
        },
      }),
      ...(editEnabled ? [createAiAgentEditFeature()] : []),
      permtestFeature,
      mockProviderFeature,
      promptStoreFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider: providerRef,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
      }),
    },
  );

  await unsafeCreateEntityTable(built.db, tenantEntity);
  await unsafeCreateEntityTable(built.db, capCounterEntity);
  await unsafeCreateEntityTable(built.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(built.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(built.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(built.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(built.db, widgetEntity);
  await unsafeCreateEntityTable(built.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(built.db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
    // prompt-store's queries resolve author labels via tenant:query:members,
    // which reads these tables directly — only the prompt-admin tests query it.
    ...(options.withPromptStore
      ? { users: userTable, tenant_memberships: tenantMembershipsTable }
      : {}),
  });
  return built;
}

let stack: TestStack;

beforeAll(async () => {
  stack = await buildAgentTestStack(true);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
  publishPreviewInvalid = false;
  publishNotesThrow = false;
});

// =============================================================================
// Helpers
// =============================================================================

function tenantUser(tenantNumber: number, userNumber: number, roles: readonly string[]) {
  return createTestUser({ id: userNumber, tenantId: testTenantId(tenantNumber), roles });
}

function admin(tenantNumber: number) {
  return tenantUser(tenantNumber, 1, ["User", "TenantAdmin"]);
}

async function selectMockProvider(
  forUser: ReturnType<typeof admin>,
  targetStack: TestStack = stack,
) {
  await targetStack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    forUser,
  );
}

async function setAgentMode(
  forUser: ReturnType<typeof admin>,
  mode: "read-only" | "approval" | "edit",
  targetStack: TestStack = stack,
) {
  await targetStack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MODE_CONFIG_KEY, value: mode },
    forUser,
  );
}

async function seedWidget(
  forUser: ReturnType<typeof admin>,
  name: string,
  targetStack: TestStack = stack,
) {
  const created = await targetStack.http.writeOk<{ id: string; data: { version: number } }>(
    WIDGET_CREATE_QN,
    { name, status: "idle" },
    forUser,
  );
  return created.id;
}

async function widgetDetail(
  forUser: ReturnType<typeof admin>,
  id: string,
  targetStack: TestStack = stack,
): Promise<{ status: string; version: number }> {
  return targetStack.http.queryOk<{ status: string; version: number }>(
    WIDGET_DETAIL_QN,
    { id },
    forUser,
  );
}

function sentToolNamesAsserted(): readonly string[] {
  const lastRequest = mockProvider.requests.at(-1);
  const names = sentActionNames(lastRequest);
  expect(names).toContain("search_widget");
  return names;
}

type ToolCallAuditRow = {
  readonly conversationId: string;
  readonly outcome: "pending" | "ok" | "error";
  readonly toolName: string;
  readonly handlerQn: string;
  readonly approval: string | null;
  readonly approvalRisk: string | null;
  readonly approvalRuleScope: string | null;
  readonly providerId: string | null;
  readonly model: string | null;
};

async function toolCallAuditRows(
  forUser: ReturnType<typeof admin>,
  targetStack: TestStack = stack,
  filters: readonly { field: string; op: "eq"; value: string }[] = [],
): Promise<readonly ToolCallAuditRow[]> {
  const result = await targetStack.http.queryOk<{ rows: readonly ToolCallAuditRow[] }>(
    TOOL_CALL_LIST_QN,
    filters.length > 0 ? { filters } : {},
    forUser,
  );
  return result.rows;
}

async function permissionRows(
  forUser: ReturnType<typeof admin>,
  targetStack: TestStack = stack,
): Promise<
  readonly { readonly handlerQn: string; readonly scope: string; readonly decision: string }[]
> {
  const result = await targetStack.http.queryOk<{
    rows: readonly {
      readonly handlerQn: string;
      readonly scope: string;
      readonly decision: string;
    }[];
  }>(PERMISSION_LIST_QN, {}, forUser);
  return result.rows;
}

async function dispatcherFor(user: ReturnType<typeof admin>, targetStack: TestStack = stack) {
  const authJwt = await targetStack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    return targetStack.app.request(String(url), {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    });
  }) as unknown as typeof fetch;
  return createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
}

async function streamTurns(
  user: ReturnType<typeof admin>,
  payload: Readonly<Record<string, unknown>>,
  targetStack: TestStack = stack,
): Promise<readonly AgentTurn[]> {
  const dispatcher = await dispatcherFor(user, targetStack);
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

function payloadOf<K extends AgentTurnPayload["kind"]>(
  turn: AgentTurn | undefined,
  kind: K,
): Extract<AgentTurnPayload, { kind: K }> | undefined {
  if (turn?.payload.kind !== kind) return undefined;
  return turn.payload as Extract<AgentTurnPayload, { kind: K }>;
}

function turnId(tenantNumber: number, conversationId: string, seq: number): string {
  return aiAgentTurnAggregateId(testTenantId(tenantNumber), conversationId, seq);
}

// =============================================================================
// Case 1 — a tenant "never" rule removes the handler from the catalog sent
// to the model, and a hallucinated call to it is refused, never dispatched.
// =============================================================================

describe("ai-agent permissions — DoD via real HTTP + SSE", () => {
  test("Case 1: tenant `never` rule hides the tool from the model and blocks a hallucinated call", async () => {
    const TENANT = 73001;
    const user = admin(TENANT);
    await selectMockProvider(user);
    const widgetId = await seedWidget(user, "Alpha Widget");
    const conversationId = randomUUID();

    // Positive control: role-filtered manifest exposes the tool before any
    // permission rule exists.
    const rawManifest = buildAgentManifest(stack.registry, {
      locale: "en",
      roles: ["User", "TenantAdmin"],
    });
    const rawCatalog = buildToolCatalog(stack.registry, rawManifest, { mode: "approval" });
    expect(rawCatalog.tools.map((t) => t.name)).toContain(WIDGET_ACTIVATE_TOOL_NAME);

    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_ACTIVATE_QN, scope: "tenant", decision: "never" },
      user,
    );

    mockProvider.scriptToolCall(WIDGET_ACTIVATE_TOOL_NAME, { id: widgetId, version: 1 });
    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Activate the Alpha widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });

    expect(sentToolNamesAsserted()).not.toContain(WIDGET_ACTIVATE_TOOL_NAME);
    const errorTurn = turns.find((t) => t.payload.kind === "error");
    expect(payloadOf(errorTurn, "error")?.reason).toBe(AGENT_REASONS.toolNotAllowed);
    expect((await widgetDetail(user, widgetId)).status).toBe("idle");
  });

  // ===========================================================================
  // Case 2 — a user "always" rule in `edit` mode auto-dispatches the write,
  // no proposal turn.
  // ===========================================================================

  test("Case 2: user `always` rule in edit mode dispatches the write without a proposal", async () => {
    const TENANT = 73002;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await setAgentMode(user, "edit");
    const widgetId = await seedWidget(user, "Beta Widget");
    const conversationId = randomUUID();

    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_ACTIVATE_QN, scope: "user", decision: "always" },
      user,
    );

    // Scripted via `script` (not the scriptToolCall convenience) so
    // respondedModel is set on the audited row below.
    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_mock_activate",
          name: WIDGET_ACTIVATE_TOOL_NAME,
          input: { id: widgetId, version: 1 },
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
      respondedModel: "mock-model-v1",
    });
    mockProvider.script({
      text: "Done.",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 5 },
      stopReason: "end_turn",
    });

    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Activate the Beta widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });

    expect(turns.find((t) => t.payload.kind === "proposal")).toBeUndefined();
    const toolTurn = turns.find(
      (t) =>
        t.payload.kind === "tool" && payloadOf(t, "tool")?.toolName === WIDGET_ACTIVATE_TOOL_NAME,
    );
    expect(payloadOf(toolTurn, "tool")?.ok).toBe(true);
    expect((await widgetDetail(user, widgetId)).status).toBe("activated");

    // Dispatched via the `always` rule, never a human approval click.
    const activateAudit = (await toolCallAuditRows(user)).find(
      (r) => r.conversationId === conversationId && r.handlerQn === WIDGET_ACTIVATE_QN,
    );
    expect(activateAudit?.approval).toBe("always-rule");
    expect(activateAudit?.outcome).toBe("ok");
    expect(activateAudit?.approvalRisk).toBe(WIDGET_ACTIVATE_RISK);
    expect(activateAudit?.approvalRuleScope).toBe("user");
    expect(activateAudit?.providerId).toBe(mockProvider.id);
    expect(activateAudit?.model).toBe("mock-model-v1");
  });

  test("a user `ask` rule keeps a tenant `always` rule from auto-dispatching that user's write in edit mode", async () => {
    const TENANT = 73050;
    const tenantAdmin = admin(TENANT);
    const member = tenantUser(TENANT, 2, ["User", "TenantAdmin"]);
    await selectMockProvider(tenantAdmin);
    await setAgentMode(tenantAdmin, "edit");
    const widgetId = await seedWidget(tenantAdmin, "Gamma Widget");
    const conversationId = randomUUID();

    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_ACTIVATE_QN, scope: "tenant", decision: "always" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_ACTIVATE_QN, scope: "user", decision: "ask" },
      member,
    );

    mockProvider.scriptToolCall(WIDGET_ACTIVATE_TOOL_NAME, { id: widgetId, version: 1 });
    const turns = await streamTurns(member, {
      conversationId,
      prompt: "Activate the Gamma widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });

    expect(turns.find((t) => t.payload.kind === "proposal")).toBeDefined();
    expect(
      turns.find(
        (t) =>
          t.payload.kind === "tool" && payloadOf(t, "tool")?.toolName === WIDGET_ACTIVATE_TOOL_NAME,
      ),
    ).toBeUndefined();
    expect((await widgetDetail(member, widgetId)).status).not.toBe("activated");
    const autoApproved = (await toolCallAuditRows(member)).find(
      (r) => r.conversationId === conversationId && r.approval === "always-rule",
    );
    expect(autoApproved).toBeUndefined();
  });

  // ===========================================================================
  // Case 3 — the same rule, but the caller has since lost the role the
  // handler requires: the manifest never includes it, so the hallucinated
  // call errors via tool_not_allowed, same as any unknown tool name.
  // ===========================================================================

  test("Case 3: role loss removes the handler from the manifest regardless of an existing `always` rule", async () => {
    const TENANT = 73003;
    const adminUser = admin(TENANT);
    await selectMockProvider(adminUser);
    const widgetId = await seedWidget(adminUser, "Gamma Widget");
    const conversationId = randomUUID();

    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_ACTIVATE_QN, scope: "user", decision: "always" },
      adminUser,
    );

    // Same tenant + same user id as adminUser, but TenantAdmin is gone —
    // models a role downgrade between requests, not a different person.
    const downgradedUser = tenantUser(TENANT, 1, ["User"]);
    mockProvider.scriptToolCall(WIDGET_ACTIVATE_TOOL_NAME, { id: widgetId, version: 1 });

    const turns = await streamTurns(downgradedUser, {
      conversationId,
      prompt: "Activate the Gamma widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });

    expect(sentToolNamesAsserted()).not.toContain(WIDGET_ACTIVATE_TOOL_NAME);
    const errorTurn = turns.find((t) => t.payload.kind === "error");
    expect(payloadOf(errorTurn, "error")?.reason).toBe(AGENT_REASONS.toolNotAllowed);
    expect((await widgetDetail(adminUser, widgetId)).status).toBe("idle");
  });

  // ===========================================================================
  // Case 4 — `always` on a `risk: "high"` handler is refused outright, no
  // rule row is written.
  // ===========================================================================

  test("Case 4: `always` on a high-risk handler is rejected, no rule row is created", async () => {
    const TENANT = 73004;
    const user = admin(TENANT);

    const rejection = await stack.http.writeErr(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_DANGEROUS_QN, scope: "user", decision: "always" },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.highRiskNoAlways });

    const rows = await permissionRows(user);
    expect(rows.find((r) => r.handlerQn === WIDGET_DANGEROUS_QN)).toBeUndefined();
  });

  // ===========================================================================
  // Case 10 — approve-always on a mixed proposal (write + low-risk query):
  // only the write gets a permanent rule, the query must not.
  // ===========================================================================

  test("Case 10: approve-always on a write + query answer runs the query at once and writes a rule for the write only", async () => {
    const TENANT = 73012;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await setAgentMode(user, "approval");
    const widgetId = await seedWidget(user, "Mixed Widget");
    const conversationId = randomUUID();

    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_mixed_activate",
          name: WIDGET_ACTIVATE_TOOL_NAME,
          input: { id: widgetId, version: 1 },
        },
        { id: "toolu_mixed_ping", name: WIDGET_PING_TOOL_NAME, input: {} },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });
    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Activate the widget and ping",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });
    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    expect(payloadOf(proposalTurn, "proposal")?.calls).toHaveLength(1);
    expect(turns.some((t) => t.payload.kind === "tool")).toBe(true);
    const proposalTurnId = turnId(TENANT, conversationId, proposalTurn?.seq ?? -1);

    await stack.http.writeOk(APPROVE_ALWAYS_QN, { conversationId, proposalTurnId }, user);

    const rows = await permissionRows(user);
    expect(rows.find((r) => r.handlerQn === WIDGET_ACTIVATE_QN)?.decision).toBe("always");
    expect(rows.find((r) => r.handlerQn === WIDGET_PING_QN)).toBeUndefined();
    expect((await widgetDetail(user, widgetId)).status).toBe("activated");

    const approvedAudit = (await toolCallAuditRows(user)).find(
      (r) => r.conversationId === conversationId && r.handlerQn === WIDGET_ACTIVATE_QN,
    );
    expect(approvedAudit?.approval).toBe("user-approved");
    expect(approvedAudit?.outcome).toBe("ok");
    expect(approvedAudit?.approvalRisk).toBe(WIDGET_ACTIVATE_RISK);
    expect(approvedAudit?.approvalRuleScope).toBeNull();
  });

  test("an always rule never auto-runs a call that declares a consequence: it waits as a proposal", async () => {
    const TENANT = 73014;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await setAgentMode(user, "edit");
    const widgetId = await seedWidget(user, "Public Widget");
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_PUBLISH_QN, scope: "user", decision: "always" },
      user,
    );

    mockProvider.scriptToolCall(WIDGET_PUBLISH_TOOL_NAME, { id: widgetId, version: 1 });
    const turns = await streamTurns(user, {
      conversationId: randomUUID(),
      prompt: "Publish the widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });

    const proposal = payloadOf(
      turns.find((t) => t.payload.kind === "proposal"),
      "proposal",
    );
    expect(proposal?.calls.map((call) => [call.handlerQn, call.consequence])).toEqual([
      [WIDGET_PUBLISH_QN, PUBLISH_CONSEQUENCE],
    ]);
    expect(turns.some((t) => t.payload.kind === "tool")).toBe(false);
    expect((await widgetDetail(user, widgetId)).status).toBe("idle");
  });

  test("approve-always on a proposal with an invalid preview is refused: no rule row, no write", async () => {
    const TENANT = 73040;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await setAgentMode(user, "approval");
    const widgetId = await seedWidget(user, "Invalid Preview Widget");
    const conversationId = randomUUID();

    mockProvider.scriptToolCall(WIDGET_PUBLISH_TOOL_NAME, { id: widgetId, version: 1 });
    publishPreviewInvalid = true;
    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Publish the widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });
    publishPreviewInvalid = false;
    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    const proposalTurnId = turnId(TENANT, conversationId, proposalTurn?.seq ?? -1);

    const rejection = await stack.http.writeErr(
      APPROVE_ALWAYS_QN,
      { conversationId, proposalTurnId },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.previewInvalid });
    expect(
      (await permissionRows(user)).find((r) => r.handlerQn === WIDGET_PUBLISH_QN),
    ).toBeUndefined();
    expect((await widgetDetail(user, widgetId)).status).toBe("idle");
  });

  test("approve-always on a proposal with unreadable notes is refused: no rule row, no write", async () => {
    const TENANT = 73041;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await setAgentMode(user, "approval");
    const widgetId = await seedWidget(user, "Unchecked Widget");
    const conversationId = randomUUID();

    mockProvider.scriptToolCall(WIDGET_PUBLISH_TOOL_NAME, { id: widgetId, version: 1 });
    publishNotesThrow = true;
    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Publish the widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });
    publishNotesThrow = false;
    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    const proposalTurnId = turnId(TENANT, conversationId, proposalTurn?.seq ?? -1);

    const rejection = await stack.http.writeErr(
      APPROVE_ALWAYS_QN,
      { conversationId, proposalTurnId },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.notesUnavailable });
    expect(
      (await permissionRows(user)).find((r) => r.handlerQn === WIDGET_PUBLISH_QN),
    ).toBeUndefined();
    expect((await widgetDetail(user, widgetId)).status).toBe("idle");
  });

  test("a re-checked proposal keeps the offer to always allow it", async () => {
    const TENANT = 73049;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await setAgentMode(user, "edit");
    const widgetId = await seedWidget(user, "Rechecked Widget");
    const conversationId = randomUUID();

    mockProvider.scriptToolCall(WIDGET_PUBLISH_TOOL_NAME, { id: widgetId, version: 1 });
    publishNotesThrow = true;
    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Publish the widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });
    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    expect(payloadOf(proposalTurn, "proposal")?.alwaysApprovable).toBe(true);
    const proposalTurnId = turnId(TENANT, conversationId, proposalTurn?.seq ?? -1);

    // The notes stay down, so the re-check finds no consequence and the offer still holds.
    const rechecked = await stack.http.writeOk<{ readonly turn: AgentTurn }>(
      "ai-agent:write:reopen",
      { conversationId, proposalTurnId },
      user,
    );
    publishNotesThrow = false;
    expect(payloadOf(rechecked.turn, "proposal")?.alwaysApprovable).toBe(true);
  });

  test("approve-always on a proposal with a consequence is refused: no rule row, no write", async () => {
    const TENANT = 73015;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await setAgentMode(user, "approval");
    const widgetId = await seedWidget(user, "Refused Widget");
    const conversationId = randomUUID();

    mockProvider.scriptToolCall(WIDGET_PUBLISH_TOOL_NAME, { id: widgetId, version: 1 });
    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Publish the widget",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });
    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    const proposalTurnId = turnId(TENANT, conversationId, proposalTurn?.seq ?? -1);

    const rejection = await stack.http.writeErr(
      APPROVE_ALWAYS_QN,
      { conversationId, proposalTurnId },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.consequenceNoAlways });
    expect(
      (await permissionRows(user)).find((r) => r.handlerQn === WIDGET_PUBLISH_QN),
    ).toBeUndefined();
    expect((await widgetDetail(user, widgetId)).status).toBe("idle");
  });

  test("approve-always on a proposal that holds an approval-required query dispatches both calls", async () => {
    const TENANT = 73013;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await setAgentMode(user, "approval");
    const widgetId = await seedWidget(user, "Audit Widget");
    auditPingCalls = 0;
    const conversationId = randomUUID();

    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_audit_activate",
          name: WIDGET_ACTIVATE_TOOL_NAME,
          input: { id: widgetId, version: 1 },
        },
        { id: "toolu_audit_ping", name: WIDGET_AUDIT_PING_TOOL_NAME, input: {} },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });
    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Activate the widget and run the audited ping",
      context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
    });
    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    expect(payloadOf(proposalTurn, "proposal")?.calls).toHaveLength(2);
    const proposalTurnId = turnId(TENANT, conversationId, proposalTurn?.seq ?? -1);

    await stack.http.writeOk(APPROVE_ALWAYS_QN, { conversationId, proposalTurnId }, user);

    const rows = await permissionRows(user);
    expect(rows.find((r) => r.handlerQn === WIDGET_ACTIVATE_QN)?.decision).toBe("always");
    expect(rows.find((r) => r.handlerQn === WIDGET_AUDIT_PING_QN)?.decision).toBe("always");
    expect((await widgetDetail(user, widgetId)).status).toBe("activated");
    expect(auditPingCalls).toBe(1);
  });

  // ===========================================================================
  // Audit rows record the risk and the deciding rule's scope, filterable.
  // ===========================================================================

  test("audit rows carry approvalRisk and approvalRuleScope and filter over the list query", async () => {
    const TENANT = 73020;
    const user = admin(TENANT);
    await selectMockProvider(user);
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_ACTIVATE_QN, scope: "tenant", decision: "always" },
      user,
    );

    await setAgentMode(user, "edit");
    const tenantRuleWidgetId = await seedWidget(user, "Tenant Rule Widget");
    const tenantRuleConversationId = randomUUID();
    mockProvider.scriptToolCall(WIDGET_ACTIVATE_TOOL_NAME, { id: tenantRuleWidgetId, version: 1 });
    mockProvider.script({
      text: "Done.",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId: tenantRuleConversationId,
      prompt: "Activate it",
      context: { workspaceId: "ws-1", locale: "en", recordId: tenantRuleWidgetId },
    });

    await setAgentMode(user, "approval");
    const approvedWidgetId = await seedWidget(user, "Approved Widget");
    const approvedConversationId = randomUUID();
    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_filter_activate",
          name: WIDGET_ACTIVATE_TOOL_NAME,
          input: { id: approvedWidgetId, version: 1 },
        },
        { id: "toolu_filter_ping", name: WIDGET_PING_TOOL_NAME, input: {} },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });
    const turns = await streamTurns(user, {
      conversationId: approvedConversationId,
      prompt: "Activate and ping",
      context: { workspaceId: "ws-1", locale: "en", recordId: approvedWidgetId },
    });
    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    await stack.http.writeOk(
      APPROVE_QN,
      {
        conversationId: approvedConversationId,
        proposalTurnId: turnId(TENANT, approvedConversationId, proposalTurn?.seq ?? -1),
      },
      user,
    );

    const all = await toolCallAuditRows(user);
    const tenantRuleRow = all.find((r) => r.conversationId === tenantRuleConversationId);
    const approvedRow = all.find(
      (r) => r.conversationId === approvedConversationId && r.handlerQn === WIDGET_ACTIVATE_QN,
    );
    const readRow = all.find(
      (r) => r.conversationId === approvedConversationId && r.handlerQn === WIDGET_PING_QN,
    );
    expect(tenantRuleRow).toMatchObject({
      approval: "always-rule",
      approvalRisk: WIDGET_ACTIVATE_RISK,
      approvalRuleScope: "tenant",
    });
    expect(approvedRow).toMatchObject({
      approval: "user-approved",
      approvalRisk: WIDGET_ACTIVATE_RISK,
      approvalRuleScope: null,
    });
    expect(readRow).toMatchObject({
      approval: "not-required",
      approvalRisk: "low",
      approvalRuleScope: null,
    });

    const handlerQnsWhere = async (field: string, value: string) =>
      (await toolCallAuditRows(user, stack, [{ field, op: "eq", value }]))
        .map((r) => `${r.conversationId}:${r.handlerQn}`)
        .sort();
    const keyOf = (row: ToolCallAuditRow | undefined) => `${row?.conversationId}:${row?.handlerQn}`;
    expect(await handlerQnsWhere("approval", "always-rule")).toEqual([keyOf(tenantRuleRow)]);
    expect(await handlerQnsWhere("approval", "user-approved")).toEqual([keyOf(approvedRow)]);
    expect(await handlerQnsWhere("approvalRuleScope", "tenant")).toEqual([keyOf(tenantRuleRow)]);
    expect(await handlerQnsWhere("approvalRuleScope", "user")).toEqual([]);
    expect(await handlerQnsWhere("approvalRisk", "low")).toEqual([keyOf(readRow)]);
    expect(await handlerQnsWhere("approvalRisk", WIDGET_ACTIVATE_RISK)).toEqual(
      [keyOf(tenantRuleRow), keyOf(approvedRow)].sort(),
    );
  });

  // ===========================================================================
  // Case 6 — set-permission on an existing (scope, handlerQn) rule updates
  // its decision in place instead of failing on the unique index.
  // ===========================================================================

  test("Case 6: setting the same (scope, handlerQn) rule twice upserts to exactly one row", async () => {
    const TENANT = 73006;
    const user = admin(TENANT);

    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_ACTIVATE_QN, scope: "user", decision: "ask" },
      user,
    );
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_ACTIVATE_QN, scope: "user", decision: "always" },
      user,
    );

    const rows = await permissionRows(user);
    const matching = rows.filter((r) => r.handlerQn === WIDGET_ACTIVATE_QN && r.scope === "user");
    expect(matching).toHaveLength(1);
    expect(matching[0]?.decision).toBe("always");
  });

  // ===========================================================================
  // Case 8 — row-level access: PERMISSION_ROW_ACCESS's WhereRule (feature.ts)
  // must show a User their own rule and every tenant rule, never another
  // user's rule.
  // ===========================================================================

  test("Case 8: a User's permission list includes own + tenant rules but not another user's", async () => {
    const TENANT = 73009;
    const tenantAdmin = admin(TENANT);
    const userA = tenantUser(TENANT, 2, ["User"]);
    const userB = tenantUser(TENANT, 3, ["User"]);

    // set-permission validates handlerQn against the CALLER's own role-
    // filtered manifest — WIDGET_ACTIVATE/DANGEROUS are TenantAdmin-only, so a
    // plain User needs a handler its own manifest actually exposes: WIDGET_PING_QN
    // (query, User+TenantAdmin access, has a description — see its r.queryHandler
    // registration above).
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_PING_QN, scope: "user", decision: "ask" },
      userA,
    );
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_PING_QN, scope: "user", decision: "ask" },
      userB,
    );
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: WIDGET_DANGEROUS_QN, scope: "tenant", decision: "never" },
      tenantAdmin,
    );

    const asA = await stack.http.queryOk<{
      rows: readonly {
        readonly handlerQn: string;
        readonly scope: string;
        readonly ownerUserId: string;
      }[];
    }>(PERMISSION_LIST_QN, {}, userA);

    expect(
      asA.rows.some(
        (r) => r.ownerUserId === userA.id && r.scope === "user" && r.handlerQn === WIDGET_PING_QN,
      ),
    ).toBe(true);
    expect(asA.rows.some((r) => r.scope === "tenant" && r.handlerQn === WIDGET_DANGEROUS_QN)).toBe(
      true,
    );
    expect(asA.rows.some((r) => r.ownerUserId === userB.id)).toBe(false);
  });
});

// =============================================================================
// Case 5 / Case 7 — both need `editEnabled` and the `ai-agent-edit` add-on
// off together; the shared stack above always has both on (Case 2 needs edit
// mode, and the addon boot-check refuses editEnabled without
// the add-on). This second stack keeps both off to reach the other legal
// side of that same invariant.
// =============================================================================

describe("ai-agent permissions — without editEnabled / ai-agent-edit", () => {
  let noAddonStack: TestStack;

  beforeAll(async () => {
    noAddonStack = await buildAgentTestStack(false);
  });

  afterAll(async () => {
    await noAddonStack.cleanup();
  });

  test("Case 5: approve-always without ai-agent-edit mounted is rejected, no rule row, no write", async () => {
    const TENANT = 73005;
    const user = admin(TENANT);
    await selectMockProvider(user, noAddonStack);
    const widgetId = await seedWidget(user, "Delta Widget", noAddonStack);
    const conversationId = randomUUID();

    mockProvider.scriptToolCall(WIDGET_ACTIVATE_TOOL_NAME, { id: widgetId, version: 1 });
    const turns = await streamTurns(
      user,
      {
        conversationId,
        prompt: "Activate the Delta widget",
        context: { workspaceId: "ws-1", locale: "en", recordId: widgetId },
      },
      noAddonStack,
    );
    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    if (!proposalTurn) throw new Error("expected a proposal turn");
    const proposalTurnId = turnId(TENANT, conversationId, proposalTurn.seq);

    const rejection = await noAddonStack.http.writeErr(
      APPROVE_ALWAYS_QN,
      { conversationId, proposalTurnId },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.toolNotAllowed });

    const rows = await permissionRows(user, noAddonStack);
    expect(rows.find((r) => r.handlerQn === WIDGET_ACTIVATE_QN)).toBeUndefined();
    expect((await widgetDetail(user, widgetId, noAddonStack)).status).toBe("idle");
  });

  test('Case 7: without editEnabled, config validation rejects "edit"; with editEnabled + the add-on, "edit" is accepted', async () => {
    const rejection = await noAddonStack.http.writeErr(
      ConfigHandlers.set,
      { key: AI_AGENT_MODE_CONFIG_KEY, value: "edit" },
      admin(73007),
    );
    expectErrorIncludes(rejection, "invalid_option");

    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: AI_AGENT_MODE_CONFIG_KEY, value: "edit" },
      admin(73008),
    );
  });
});

// =============================================================================
// Case 9 — prompt-store's `revert` is high risk: an
// `always` rule on it must be refused like any other high-risk handler
// (Case 4's pattern), and in edit mode a scripted revert call must still
// produce a proposal, never an auto-dispatch — mounts the real prompt-store
// feature so this exercises the actual agent-exposed handler, not a stand-in.
// =============================================================================

describe("ai-agent permissions — prompt-store revert is never auto-approved", () => {
  let promptStack: TestStack;
  const REVERT_TOOL_NAME = toolNameForQn(PromptStoreHandlers.revert);

  beforeAll(async () => {
    promptStack = await buildAgentTestStack(true, { withPromptStore: true });
  });

  afterAll(async () => {
    await promptStack.cleanup();
  });

  test("Case 9a: `always` on prompt-store:write:revert is rejected, no rule row", async () => {
    const TENANT = 73010;
    const user = admin(TENANT);

    const rejection = await promptStack.http.writeErr(
      SET_PERMISSION_QN,
      { handlerQn: PromptStoreHandlers.revert, scope: "user", decision: "always" },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.highRiskNoAlways });

    const rows = await permissionRows(user, promptStack);
    expect(rows.find((r) => r.handlerQn === PromptStoreHandlers.revert)).toBeUndefined();
  });

  test("Case 9b: edit mode still turns a scripted revert call into a proposal, no revision appended", async () => {
    const TENANT = 73011;
    const user = admin(TENANT);
    await selectMockProvider(user, promptStack);
    await setAgentMode(user, "edit", promptStack);
    const conversationId = randomUUID();
    const promptKey = `gate-probe:${TENANT}`;

    // Seed a revertible v1 directly (not through the agent).
    await promptStack.http.writeOk(PromptStoreHandlers.edit, { promptKey, content: "v1" }, user);

    mockProvider.scriptToolCall(REVERT_TOOL_NAME, { promptKey, toRevision: 1 });

    const turns = await streamTurns(
      user,
      {
        conversationId,
        prompt: `Revert prompt ${promptKey} to revision 1`,
        context: { workspaceId: "ws-1", locale: "en" },
      },
      promptStack,
    );

    const proposalTurn = turns.find((t) => t.payload.kind === "proposal");
    expect(payloadOf(proposalTurn, "proposal")?.calls[0]?.toolName).toBe(REVERT_TOOL_NAME);
    expect(turns.find((t) => t.payload.kind === "tool")).toBeUndefined();

    const detail = await promptStack.http.queryOk<{ readonly revision: number } | null>(
      PromptStoreQueries.detail,
      { promptKey },
      user,
    );
    expect(detail?.revision).toBe(1);
  });
});
