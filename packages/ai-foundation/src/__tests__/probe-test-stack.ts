// A stack with readiness and ai-foundation plus a fake anthropic adapter whose model listing and
// chat answer the tests steer, for the system-check probes. The worker lane runs the probe job on
// drainJobs().

import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  buildEnvConfigOverrides,
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createReadinessFeature,
  ReadinessQueries,
  ReadinessWrites,
} from "@cosmicdrift/kumiko-bundled-features/readiness";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { CatalogModelRecord } from "../connections/types.ts";
import { createAiFoundationFeature, type LLMProviderPlugin } from "../feature.ts";
import type { LLMProvider, ModelCapabilities } from "../providers/types.ts";

export const LISTED_MODEL = "listed-model";
export const TEXT_CONNECTION_QN = "ai-foundation:config:text-connection";
export const TEXT_MODEL_QN = "ai-foundation:config:text-model";
export const PLATFORM_ANTHROPIC_KEY_QN = "ai-foundation:config:platform-anthropic-api-key";
export const PLATFORM_ANTHROPIC = "platform:anthropic";

const CAPABILITIES: ModelCapabilities = {
  efforts: [],
  maxOutputTokens: 1000,
  maxNonStreamingOutputTokens: 1000,
  inputMimeTypes: [],
  toolUse: false,
  forcedToolChoice: false,
  streaming: false,
};

/** What the fake adapter does next; tests set it before a run and reset it in beforeEach. */
export const adapter = {
  chatCalls: 0,
  listing: async (): Promise<readonly CatalogModelRecord[]> => [{ id: LISTED_MODEL }],
  answer: async (): Promise<string> => "",
  fixedModels: [] as readonly string[],
  allowedOnPlatform: undefined as readonly string[] | undefined,
};

export function resetAdapter(): void {
  adapter.chatCalls = 0;
  adapter.listing = async () => [{ id: LISTED_MODEL }];
  adapter.answer = async () => "";
  adapter.fixedModels = [];
  adapter.allowedOnPlatform = undefined;
}

// The registered extension is a copy, so a default model cannot follow a test's mutation: one kind has a default, the other none.
function fakePlugin(defaultModel: string | undefined): LLMProviderPlugin {
  return {
    defaultModel,
    build: async (_ctx, _tenantId, overrides) => {
      const provider: LLMProvider = {
        id: overrides.model,
        displayName: overrides.model,
        capabilities: CAPABILITIES,
        chat: async () => {
          adapter.chatCalls++;
          return {
            text: await adapter.answer(),
            toolCalls: [],
            usage: { inputTokens: 1, outputTokens: 1 },
            stopReason: "end_turn",
          };
        },
      };
      return provider;
    },
    capabilitiesFor: async (_ctx, scope, model) =>
      adapter.fixedModels.includes(model) || scope.catalog?.some((entry) => entry.id === model)
        ? CAPABILITIES
        : undefined,
    modelsFor: async () => [LISTED_MODEL],
    defaultEndpoint: "https://provider.invalid/v1",
    listModels: () => adapter.listing(),
  };
}

const adapterFeature = defineFeature("test-probe-adapter", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "anthropic", ...fakePlugin(LISTED_MODEL) });
  r.applyExtension({ name: "llmProvider", entity: "openai", ...fakePlugin(undefined) });
});

export async function setupProbeStack(
  options: {
    readonly withCapCounter?: boolean;
    readonly appEnv?: Readonly<Record<string, string>>;
  } = {},
): Promise<TestStack> {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  return setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      ...(options.withCapCounter === false ? [] : [createCapCounterFeature()]),
      createReadinessFeature(),
      createAiFoundationFeature({ resolvePlatformModels: () => adapter.allowedOnPlatform }),
      adapterFeature,
    ],
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [] },
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver(
        options.appEnv && { appOverrides: buildEnvConfigOverrides(registry, options.appEnv) },
      );
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
}

export async function connectTenant(
  stack: TestStack,
  admin: SessionUser,
  apiKey: string,
  kind: "anthropic" | "openai" = "anthropic",
): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    { name: "Probe provider", kind, apiKey },
    admin,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: TEXT_CONNECTION_QN, value: created.id, scope: "tenant" },
    admin,
  );
  return created.id;
}

export async function setTenantConfig(
  stack: TestStack,
  admin: SessionUser,
  key: string,
  value: string,
): Promise<void> {
  await stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "tenant" }, admin);
}

export type ProbeRow = {
  probe: string;
  status: string;
  durationMs: number | null;
  message: { i18nKey: string };
  label: { i18nKey: string };
  fixScreen?: string;
};

export async function runProbes(
  stack: TestStack,
  user: SessionUser,
  includePaid: boolean,
): Promise<{ runId: string; rows: ProbeRow[] }> {
  const started = await stack.http.writeOk<{ runId: string }>(
    ReadinessWrites.runProbes,
    { includePaid },
    // The framework reserves includePaid for SystemAdmins.
    includePaid ? { ...user, roles: [...user.roles, "SystemAdmin"] } : user,
  );
  await stack.drainJobs();
  const { rows } = await stack.http.queryOk<{ rows: ProbeRow[] }>(
    ReadinessQueries.latestResults,
    {},
    user,
  );
  return { runId: started.runId, rows };
}

export const rowsOf = (rows: readonly ProbeRow[], probe: string) =>
  rows.filter((row) => row.probe === `ai-foundation:probe:${probe}`);

// Marks the current end of the event log; the returned reader lists only events appended after it.
type LoggedEvent = {
  readonly id: string;
  readonly tenantId: string;
  readonly aggregateId: string;
  readonly aggregateType: string;
};

export async function markEvents(stack: TestStack) {
  const known = new Set(
    (await selectMany<LoggedEvent>(stack.db, eventsTable, {})).map((event) => event.id),
  );
  return async () =>
    (await selectMany<LoggedEvent>(stack.db, eventsTable, {})).filter(
      (event) => !known.has(event.id),
    );
}
