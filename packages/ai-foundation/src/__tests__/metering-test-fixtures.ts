// Shared fixtures for the platform-metering integration tests: a real
// llmProvider plugin that declares its credentials via defineProviderCredentials
// (nothing is faked about the key source) plus a probe feature whose handlers
// and job are driven over HTTP / the job runner.

import {
  type CalendarCapUsageReservation,
  reserveCalendarCapUsage,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { buildEntityTable, requireSystemDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type JobContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  createLLMProviderForTenant,
  type LLMProviderPlugin,
  resolveProviderForModelSettings,
} from "../feature.ts";
import {
  currentIsoWeekStartIso,
  PLATFORM_TOKENS_CAP_NAME,
  platformBookingOutsideTransactionDb,
  settleReservation,
} from "../providers/platform-metering.ts";
import type {
  ChatRequest,
  ChatStreamDelta,
  LLMProvider,
  ModelCapabilities,
} from "../providers/types.ts";
import { modelSettingsSchema } from "../providers/types.ts";

export const CHAT_REQUEST: ChatRequest = {
  cacheable: [],
  messages: [{ role: "user", content: "hi" }],
};
export const USAGE = { inputTokens: 300, outputTokens: 200 };
export const PLATFORM_KEY = "sk-test-platform-key";
export const TENANT_KEY = "sk-test-tenant-key";

/** The platform connections the metered adapter serves. */
export const PLATFORM_ANTHROPIC = "platform:anthropic";
export const PLATFORM_OPENAI_COMPAT = "platform:openai-compat";
export const PLATFORM_ANTHROPIC_KEY_QN = "ai-foundation:config:platform-anthropic-api-key";
export const PLATFORM_OPENAI_COMPAT_KEY_QN = "ai-foundation:config:platform-openai-compat-api-key";
export const TEXT_CONNECTION_QN = "ai-foundation:config:text-connection";

/** The tenant brings its own key: creates a connection with it and makes it the tenant's text connection. */
export async function connectOwnKey(
  stack: TestStack,
  admin: SessionUser,
  options: {
    readonly kind?: "anthropic" | "openai-compatible";
    readonly endpoint?: string;
    readonly apiKey?: string;
  } = {},
): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    "ai-foundation:write:ai-connection:create",
    {
      name: "Own connection",
      kind: options.kind ?? "anthropic",
      ...(options.endpoint !== undefined && { endpoint: options.endpoint }),
      ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : { apiKey: TENANT_KEY }),
    },
    admin,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: TEXT_CONNECTION_QN, value: created.id, scope: "tenant" },
    admin,
  );
  return created.id;
}

export function resetProviderState(): void {
  providerState.chatCalls = 0;
  providerState.lastApiKey = undefined;
  providerState.lastEndpoint = undefined;
  providerState.lastRequest = undefined;
  providerState.streamScript = undefined;
  providerState.chatThrows = undefined;
  providerState.answerBarrier = undefined;
  providerState.usageWithinMaxTokens = false;
  providerState.chatRequest = undefined;
  providerState.inputTokensPerNonAsciiChar = false;
}

export type AnswerBarrier = {
  readonly holdAtProvider: () => Promise<void>;
  readonly noteRejectedRequest: () => void;
};

// The provider answers only once every expected request either reached it or came back rejected,
// so parallel calls overlap in their before-call phase without any sleeping.
export function createAnswerBarrier(expectedRequests: number): AnswerBarrier {
  const held: (() => void)[] = [];
  let reachedProvider = 0;
  let rejected = 0;
  const releaseWhenAllAccountedFor = (): void => {
    if (reachedProvider + rejected < expectedRequests) return;
    for (const release of held.splice(0)) release();
  };
  return {
    holdAtProvider: () =>
      new Promise<void>((resolve) => {
        reachedProvider++;
        held.push(resolve);
        releaseWhenAllAccountedFor();
      }),
    noteRejectedRequest: () => {
      rejected++;
      releaseWhenAllAccountedFor();
    },
  };
}

type StreamScript = { readonly deltas: readonly ChatStreamDelta[]; readonly thenThrow?: Error };

// Mutable per-test script for what the mock provider does; reset in beforeEach.
export const providerState = {
  chatCalls: 0,
  lastApiKey: undefined as string | undefined,
  lastEndpoint: undefined as string | undefined,
  lastRequest: undefined as ChatRequest | undefined,
  streamScript: undefined as StreamScript | undefined,
  chatThrows: undefined as Error | undefined,
  /** Opt-in: chat() waits at the barrier before it answers. */
  answerBarrier: undefined as AnswerBarrier | undefined,
  /** Opt-in: the reported output never exceeds the request's maxTokens, like a real model's. */
  usageWithinMaxTokens: false,
  /** Opt-in: the chat-with probe sends this instead of CHAT_REQUEST. */
  chatRequest: undefined as ChatRequest | undefined,
  /** Opt-in: reported input tokens = one per non-ASCII character of the message text, like CJK tokenizing. */
  inputTokensPerNonAsciiChar: false,
};

const METERED_MODEL = "metered-test";
const METERED_CAPABILITIES: ModelCapabilities = {
  efforts: [],
  maxOutputTokens: 64_000,
  maxNonStreamingOutputTokens: 16_000,
  inputMimeTypes: [],
  toolUse: false,
  forcedToolChoice: false,
  streaming: true,
};

function meteredMockProvider(apiKey: string): LLMProvider {
  providerState.lastApiKey = apiKey;
  const reportedInput = (request: ChatRequest): number =>
    providerState.inputTokensPerNonAsciiChar
      ? [
          ...request.messages
            .map((message) => (typeof message.content === "string" ? message.content : ""))
            .join(""),
        ].filter((char) => char.charCodeAt(0) >= 0x80).length
      : USAGE.inputTokens;
  const responseFor = (request: ChatRequest) => ({
    text: "ok",
    toolCalls: [],
    usage: {
      inputTokens: reportedInput(request),
      outputTokens:
        providerState.usageWithinMaxTokens && request.maxTokens !== undefined
          ? Math.min(USAGE.outputTokens, request.maxTokens)
          : USAGE.outputTokens,
    },
    stopReason: "end_turn" as const,
  });
  return {
    id: "metered-test",
    displayName: "metered-test",
    capabilities: METERED_CAPABILITIES,
    chat: async (request) => {
      providerState.chatCalls++;
      providerState.lastRequest = request;
      if (providerState.chatThrows) throw providerState.chatThrows;
      await providerState.answerBarrier?.holdAtProvider();
      return responseFor(request);
    },
    chatStream: async function* (request) {
      providerState.chatCalls++;
      providerState.lastRequest = request;
      const script = providerState.streamScript;
      if (script) {
        yield* script.deltas;
        if (script.thenThrow) throw script.thenThrow;
        return;
      }
      yield { kind: "text" as const, text: "o" };
      yield { kind: "done" as const, response: responseFor(request) };
    },
  };
}

// Registers the metered test adapter under two connection kinds, so a call can name a connection
// that is not the tenant default: `anthropic` (platform:anthropic) and `openai` (platform:openai-compat
// without an address), plus `openai-compatible` for tenant connections with their own address. The route the foundation resolved is what `lastApiKey` records.
// `listedModels` gives the adapter a live listing; without it a connection stays "unchecked".
export function createMeteredProviderFeature(listedModels?: readonly string[]) {
  return defineFeature("ai-provider-metered-test", (r) => {
    r.requires({ features: ["config"] });
    r.requires({ features: ["secrets"] });
    r.requires({ features: ["ai-foundation"] });
    const plugin: LLMProviderPlugin = {
      build: async (_ctx, _tenantId, _overrides, route) => {
        providerState.lastEndpoint = route.endpoint;
        return meteredMockProvider(route.apiKey ?? "");
      },
      capabilitiesFor: async (_ctx, _scope, model) =>
        model === METERED_MODEL ? METERED_CAPABILITIES : undefined,
      modelsFor: async () => [METERED_MODEL],
      defaultModel: METERED_MODEL,
      ...(listedModels && {
        defaultEndpoint: "https://provider.invalid/v1",
        listModels: async () => listedModels.map((id) => ({ id })),
      }),
    };
    r.applyExtension({ name: "llmProvider", entity: "anthropic", ...plugin });
    r.applyExtension({ name: "llmProvider", entity: "openai", ...plugin });
    r.applyExtension({ name: "llmProvider", entity: "openai-compatible", ...plugin });
  });
}

export const meteredProviderFeature = createMeteredProviderFeature();

export const SETTLE_RESERVATION_RESERVED_TOKENS = 1000;

// Fails the first `failures` settle calls before the real settle runs, like a dropped connection.
function failingSettleFirst(
  reservation: CalendarCapUsageReservation,
  failures: number,
): CalendarCapUsageReservation {
  let remaining = failures;
  return {
    reservationId: reservation.reservationId,
    amount: reservation.amount,
    counterValue: reservation.counterValue,
    release: () => reservation.release(),
    settle: async (actualAmount) => {
      if (remaining > 0) {
        remaining -= 1;
        throw new Error("transient settle failure");
      }
      await reservation.settle(actualAmount);
    },
  };
}

const chatForPayloadTenant = async (
  payload: Readonly<Record<string, unknown>>,
  ctx: JobContext,
): Promise<void> => {
  const tenantId = payload["tenantId"] as string; // @cast-boundary dispatch() payload
  const provider = await createLLMProviderForTenant(ctx, tenantId);
  await provider.chat(CHAT_REQUEST);
};

export const TIER_ENTITY_NAME = "test-tier";
const tierEntity = createEntity({
  name: TIER_ENTITY_NAME,
  table: "test_metering_tiers",
  fields: {
    tier: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});
export const tierTable = buildEntityTable(tierEntity);

export const CREATE_TIER = `test-metering-probe:write:${TIER_ENTITY_NAME}:create`;

export const probeFeature = defineFeature("test-metering-probe", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.crud(tierEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
  });
  const chatForTenant = async (
    payload: { readonly tenantId: string },
    ctx: Parameters<typeof createLLMProviderForTenant>[0],
  ) => {
    const provider = await createLLMProviderForTenant(ctx, payload.tenantId);
    await provider.chat(CHAT_REQUEST);
    return { isSuccess: true as const, data: {} };
  };
  r.writeHandler({
    name: "chat-for-tenant",
    schema: z.object({ tenantId: z.string() }),
    handler: (event, ctx) => chatForTenant(event.payload, ctx),
    access: { roles: ["User"] },
    escapeHatch: {
      reason: "test probe: meter a call for another tenant, as a platform-level caller would",
      grants: ["unsafeRaw"],
    },
  });
  r.writeHandler({
    name: "chat",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const provider = await createLLMProviderForTenant(ctx, ctx.user.tenantId);
      await provider.chat(CHAT_REQUEST);
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "chat-with",
    schema: modelSettingsSchema,
    handler: async (event, ctx) => {
      const provider = await resolveProviderForModelSettings(
        ctx,
        ctx.user.tenantId,
        event.payload,
        "test-metering-probe:write:chat-with",
      );
      await provider.chat(providerState.chatRequest ?? CHAT_REQUEST);
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "stream",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const provider = await createLLMProviderForTenant(ctx, ctx.user.tenantId);
      for await (const _delta of provider.chatStream?.(CHAT_REQUEST) ?? []) {
        // drain: booking happens when the done delta passes through
      }
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "stream-collect",
    schema: z.object({ breakAfterFirstText: z.boolean().optional() }),
    handler: async (event, ctx) => {
      const provider = await createLLMProviderForTenant(ctx, ctx.user.tenantId);
      const kinds: string[] = [];
      for await (const delta of provider.chatStream?.(providerState.chatRequest ?? CHAT_REQUEST) ??
        []) {
        kinds.push(delta.kind);
        if (event.payload.breakAfterFirstText && delta.kind === "text") break;
      }
      return { isSuccess: true as const, data: { kinds } };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "capabilities",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const provider = await createLLMProviderForTenant(ctx, ctx.user.tenantId);
      return { isSuccess: true as const, data: { streaming: provider.capabilities.streaming } };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "settle-reservation",
    schema: z.object({ failures: z.number().int().min(0), settles: z.number().int().min(1) }),
    handler: async (event, ctx) => {
      const periodStartIso = currentIsoWeekStartIso();
      const reservation = await reserveCalendarCapUsage(ctx, {
        capName: PLATFORM_TOKENS_CAP_NAME,
        periodStartIso,
        limit: 50_000,
        profile: "burstable",
        amount: SETTLE_RESERVATION_RESERVED_TOKENS,
      });
      const flaky = failingSettleFirst(reservation, event.payload.failures);
      for (let settle = 0; settle < event.payload.settles; settle++) {
        await settleReservation(ctx, flaky, USAGE, { buildBookingCtx: () => ctx, periodStartIso });
      }
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  r.job({ name: "chat-job", trigger: { manual: true }, retries: 0, handler: chatForPayloadTenant });
});

// r.systemScope() jobs get ctx.systemDb without an outside-transaction source.
export const systemProbeFeature = defineFeature("test-metering-system-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler({
    name: "chat-for-tenant",
    schema: z.object({ tenantId: z.string() }),
    handler: async (event, ctx) => {
      const provider = await createLLMProviderForTenant(ctx, event.payload.tenantId);
      await provider.chat(CHAT_REQUEST);
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "chat-for-tenant-then-fail",
    schema: z.object({ tenantId: z.string() }),
    handler: async (event, ctx) => {
      const provider = await createLLMProviderForTenant(ctx, event.payload.tenantId);
      await provider.chat(CHAT_REQUEST);
      throw new Error("handler fails after the provider call, rolling back its transaction");
    },
    access: { roles: ["User"] },
  });
  r.writeHandler({
    name: "booking-handle-tier-tenants",
    schema: z.object({ tenantId: z.string() }),
    handler: async (event, ctx) => {
      const systemDb = requireSystemDb(ctx, "booking-handle-tier-tenants");
      const handle = platformBookingOutsideTransactionDb(systemDb, event.payload.tenantId);
      const rows = handle
        ? await selectMany<{ readonly tenantId: string }>(handle, tierTable, {})
        : [];
      return { isSuccess: true as const, data: { tenantIds: rows.map((row) => row.tenantId) } };
    },
    access: { roles: ["User"] },
  });
  r.job({ name: "chat-job", trigger: { manual: true }, retries: 0, handler: chatForPayloadTenant });
});

// Whole seconds of 8 kB/s mono 16-bit audio: 8000 bytes per second, header says so.
export function wavSeconds(seconds: number): string {
  const dataBytes = seconds * 8000;
  const header = new DataView(new ArrayBuffer(44));
  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++)
      header.setUint8(offset + index, text.charCodeAt(index));
  };
  ascii(0, "RIFF");
  header.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 4000, true);
  header.setUint32(28, 8000, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  ascii(36, "data");
  header.setUint32(40, dataBytes, true);
  const bytes = new Uint8Array(44 + dataBytes);
  bytes.set(new Uint8Array(header.buffer));
  return Buffer.from(bytes).toString("base64");
}
