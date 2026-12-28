// kumiko-feature-version: 1
//
// ai-agent — tool-loop agent core. `ai-agent:stream:turn` drives the
// provider round-trips (agent-loop.ts) and streams persisted turns back to
// the caller; `ai-agent:write:approve` / `:reject` resolve a pending
// `proposal` turn created when the loop hits a write tool in "approval"
// mode. Turn appends and tool-call audit rows go through the internal
// `appendTurn` / `startToolCallAudit` functions — deliberately NOT registered write
// handlers, so no client can reach them.
//
// **Security invariants enforced here (not just documented):**
//   - Conversation ownership: a client supplies `conversationId` freely, so
//     every entry point re-checks that every existing turn's `authorId`
//     belongs to the caller before touching it (see `foreignTurnIn`).
//   - Turn authorship is not forgeable: only `stream:turn` / `approve` /
//     `reject` can persist a turn, so an `assistant`/`tool`/`proposal` turn
//     in the history was produced by the loop, not POSTed by the user.
//   - Mode is server-clamped: a client's `modeOverride` can only narrow the
//     tenant's configured mode (`clampAgentMode`), never widen it — approve
//     re-derives the tenant's CURRENT mode and rebuilds the catalog from it,
//     so a mode downgrade between propose and approve is honored.
//   - Every tool dispatch (stream loop AND approve) runs as the real caller
//     (`event.user`) — never `createSystemUser`/a system query — so the
//     full access/validation/hook pipeline applies exactly as it would to a
//     direct HTTP call.

import type { ContentInputMimeType } from "@cosmicdrift/kumiko-ai-foundation";
import {
  aiFoundationFeature,
  createSpeechProviderForTenant,
  createStreamingTranscribeProviderForTenant,
  createTranscribeProviderForTenant,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  CAP_COUNTER_FEATURE,
  CapExceededError,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  documentExtractEntity,
  listIngestibleMimeTypes,
} from "@cosmicdrift/kumiko-bundled-features/document-ingest-foundation";
import {
  access,
  createTenantConfig,
  createUserConfig,
  defineEntityListHandler,
  defineFeature,
  type FeatureDefinition,
  hasAccess,
} from "@cosmicdrift/kumiko-framework/engine";
import { registerPromptTemplate } from "@cosmicdrift/kumiko-prompt-store";
import * as z from "zod";
import {
  type AiAgentFeatureOptions,
  buildConversationRowAccess,
  buildPermissionRowAccess,
  CAP_NAME,
  DEFAULT_MONTHLY_TOKEN_LIMIT,
  validateDenyQns,
  validateEditAddonCoupling,
} from "./access-rules.ts";
import { buildApproveHandler, buildReopenHandler } from "./approve-handlers.ts";
import { loadAttachmentSummariesByIds, resolveIngestReadiness } from "./attachment-store.ts";
import { listToolReadableMimeTypes } from "./attachment-tool-readable.ts";
import {
  AI_AGENT_ATTACHMENTS_FEATURE_NAME,
  ATTACHMENT_ENTITY_NAME,
  ATTACHMENT_POLICY_QN,
  ATTACHMENT_STATUS_QN,
  type AttachmentPolicy,
  type AttachmentRef,
  type AttachmentStatusEntry,
  effectiveAttachmentTypes,
  MAX_ATTACHMENT_BYTES_PER_CONVERSATION,
  MAX_ATTACHMENTS_PER_CONVERSATION,
  resolveAttachmentDelivery,
} from "./attachments.ts";
import {
  BACKGROUND_TURN_RUNNER_EXPORT,
  buildBackgroundPreparedHandler,
  createBackgroundTurnRunner,
} from "./background-turn.ts";
import { DEFAULT_USER_SHARE_PERCENT } from "./cap.ts";
import {
  AI_AGENT_FEATURE_NAME,
  APPROVE_ALWAYS_QN,
  APPROVE_QN,
  adminRolesWith,
  BACKGROUND_PREPARED_QN,
  CONVERSATION_LIST_QN,
  CONVERSATION_TURNS_QN,
  callerAccessFor,
  callerRolesWith,
  PERMISSION_LIST_QN,
  REJECT_QN,
  RENAME_CONVERSATION_QN,
  REOPEN_QN,
  SET_PERMISSION_QN,
  SPEAK_QN,
  SPEECH_POLICY_QN,
  TOOL_CALL_LIST_QN,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
  TURN_LIST_QN,
  TURN_STREAM_QN,
  transcribeRolesWith,
} from "./constants.ts";
import {
  buildApproveAlwaysHandler,
  buildConversationTurnsHandler,
  buildRejectHandler,
  buildRenameConversationHandler,
  buildSetPermissionHandler,
} from "./conversation-handlers.ts";
import {
  type AiAgentTurnRow,
  aiAgentConversationAggregateId,
  aiAgentConversationTableFromRegistry,
  aiAgentTurnAggregateId,
  aiAgentTurnTableFromRegistry,
  CONVERSATION_ENTITY_NAME,
} from "./conversation-ownership.ts";
import {
  aiAgentConversationEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  TOOL_CALL_ENTITY_NAME,
  TURN_ENTITY_NAME,
} from "./entity.ts";
import { AI_AGENT_I18N } from "./i18n/index.ts";
import {
  buildLiveTranscriptionBookHandler,
  buildLiveTranscriptionReserveHandler,
  buildLiveTranscriptionStartHandler,
} from "./live-transcription.ts";
import { buildLiveTranscriptionRoute } from "./live-transcription-route.ts";
import { AI_AGENT_PERMISSION_ENTITY_NAME, aiAgentPermissionEntity } from "./permission-entity.ts";
import { AI_AGENT_SYSTEM_PROMPT } from "./prompt.ts";
import { AI_AGENT_PROMPT_KEY, resolveAgentPromptAndProvider } from "./prompt-and-provider.ts";
import {
  myPermissionsScreen,
  permissionsScreen,
  setMyPermissionScreen,
  setTenantPermissionScreen,
} from "./screens.ts";
import {
  buildSlashCommandsHandler,
  validateSlashCommandOptions,
  validateSlashCommandTargets,
} from "./slash-commands.ts";
import { buildSpeakHandler } from "./speak.ts";
import { buildStreamTurnHandler } from "./stream-turn-handler.ts";
import { templateToolCallNotes } from "./template-tool-notes.ts";
import { isStreamingNotSupported, isTenantSetupGap } from "./tenant-setup-gap.ts";
import { chainedToolCallNotes } from "./tool-call-notes.ts";
import { buildTranscribeHandler } from "./transcribe.ts";

export {
  type AiAgentFeatureOptions,
  buildConversationRowAccess,
  buildPermissionRowAccess,
  CONVERSATION_ROW_ACCESS,
  PERMISSION_ROW_ACCESS,
  validateDenyQns,
  validateEditAddonCoupling,
} from "./access-rules.ts";
export type { ReopenResult } from "./approve-handlers.ts";
export type { ApproveResult } from "./approve-pipeline.ts";
export { aiAgentToolCallTableFromRegistry } from "./turn-persistence.ts";
export {
  AI_AGENT_FEATURE_NAME,
  type AiAgentTurnRow,
  APPROVE_ALWAYS_QN,
  APPROVE_QN,
  aiAgentConversationAggregateId,
  aiAgentConversationTableFromRegistry,
  aiAgentTurnAggregateId,
  aiAgentTurnTableFromRegistry,
  BACKGROUND_PREPARED_QN,
  CONVERSATION_LIST_QN,
  CONVERSATION_TURNS_QN,
  PERMISSION_LIST_QN,
  REJECT_QN,
  RENAME_CONVERSATION_QN,
  REOPEN_QN,
  SET_PERMISSION_QN,
  SPEAK_QN,
  SPEECH_POLICY_QN,
  TOOL_CALL_LIST_QN,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
  TURN_LIST_QN,
  TURN_STREAM_QN,
};

// =============================================================================
// Feature-definition
// =============================================================================

export function createAiAgentFeature(options: AiAgentFeatureOptions = {}): FeatureDefinition {
  const adminRoles = adminRolesWith(options.additionalAdminRoles);
  const callerRoles = callerRolesWith(options.additionalCallerRoles, adminRoles);
  const callerAccess = callerAccessFor(callerRoles);
  const adminAccess = callerAccessFor(adminRoles);
  const transcribeAccess = callerAccessFor(
    transcribeRolesWith(callerRoles, options.additionalTranscribeRoles),
  );
  const permissionEntity = {
    ...aiAgentPermissionEntity,
    access: { read: buildPermissionRowAccess(callerRoles, adminRoles) },
    name: AI_AGENT_PERMISSION_ENTITY_NAME,
  };
  const conversationEntity = {
    ...aiAgentConversationEntity,
    access: { read: buildConversationRowAccess(callerRoles) },
    name: CONVERSATION_ENTITY_NAME,
  };
  return defineFeature(AI_AGENT_FEATURE_NAME, (r) => {
    r.describe(
      "In-app tool-loop agent. `ai-agent:stream:turn` resolves a user prompt against the tenant's LLM provider and the role-filtered tool catalog derived from the registry (search/find/get/list for every mounted entity, plus navigate/open_form/ask_user), streaming persisted `ai-agent-turn` rows back to the caller as they're produced. A tool call needs human approval whenever its handler is a write, or a query whose `agent.risk` is above \"low\" (e.g. one that spends provider budget or reads sensitive data) — in `approval` mode such a call is never dispatched directly, it turns into a `proposal` turn that `ai-agent:write:approve` / `:reject` resolve explicitly. `read-only` mode never exposes an approval-required tool to the model at all. `edit` mode (opt-in via `editEnabled`) auto-dispatches an approval-required call whose handler has an `always` permission rule and isn't high-risk; see permissions.ts. Requires ai-foundation (LLM provider), prompt-store (system prompt and model settings under the key `ai-agent:system`), tenant, and cap-counter (monthly token budget for the agent's own provider calls — model calls a tool's handler makes while the agent dispatches it (in a turn or on approve) are admitted against and booked into this cap too, on the platform key and on a tenant's own key). `tokenMeterCapName` additionally books every provider response's full token count (cache tokens included) to a usage-only cap-counter meter that is never enforced. The provider is resolved through prompt-store/ai-foundation, so turns on the platform key also count against ai-foundation's platform token budget, which the tenant shares with all other AI features.",
    );
    r.uiHints({ displayLabel: "AI Agent", category: "ai", recommended: false });
    r.requires({ features: [aiFoundationFeature.name] });
    r.requires({ features: ["prompt-store"] });
    registerPromptTemplate(r, AI_AGENT_PROMPT_KEY, { fallback: AI_AGENT_SYSTEM_PROMPT });
    r.requires({ features: ["tenant"] });
    r.requires({ features: [CAP_COUNTER_FEATURE] });
    r.translations({ keys: AI_AGENT_I18N });
    r.bootCheck(({ features }) =>
      validateEditAddonCoupling(features, options.editEnabled === true),
    );
    r.bootCheck(({ features }) => validateDenyQns(features, options.denyQns ?? []));
    const slashCommands = options.slashCommands ?? [];
    validateSlashCommandOptions(slashCommands);
    r.bootCheck(({ features }) =>
      validateSlashCommandTargets(features, slashCommands, options.denyQns ?? []),
    );
    if (options.tokenMeterCapName === "") {
      throw new Error("[ai-agent] tokenMeterCapName must not be an empty string.");
    }
    if (options.tokenMeterCapName === CAP_NAME) {
      throw new Error(
        `[ai-agent] tokenMeterCapName must not be "${CAP_NAME}": that is the agent's own enforced cap, and every round would be booked into it twice.`,
      );
    }

    const modeConfigKey = r.config({
      keys: {
        mode: createTenantConfig("select", {
          default: "approval",
          options: options.editEnabled
            ? ["read-only", "approval", "edit"]
            : ["read-only", "approval"],
          write: access.roles(...adminRoles),
          mask: { title: "ai-agent.mode", icon: "sparkles", order: 1 },
        }),
      },
    }).mode;

    const tokenLimitConfigKey = r.config({
      keys: {
        monthlyTokenLimit: createTenantConfig("number", {
          default: DEFAULT_MONTHLY_TOKEN_LIMIT,
          bounds: { min: 1, max: 100_000_000 },
          write: access.roles(...adminRoles),
          mask: { title: "ai-agent.tokenLimit", icon: "gauge", order: 2 },
        }),
      },
    }).monthlyTokenLimit;

    const { userCapShareEnabled, userCapSharePercent } = r.config({
      keys: {
        userCapShareEnabled: createTenantConfig("boolean", {
          default: false,
          write: access.roles(...adminRoles),
          mask: { title: "ai-agent.userCapShareEnabled", icon: "users", order: 3 },
        }),
        userCapSharePercent: createTenantConfig("number", {
          default: DEFAULT_USER_SHARE_PERCENT,
          bounds: { min: 1, max: 100 },
          write: access.roles(...adminRoles),
          mask: { title: "ai-agent.userCapSharePercent", icon: "gauge", order: 4 },
        }),
      },
    });

    const capConfigKeys = {
      tokenLimit: tokenLimitConfigKey,
      userShareEnabled: userCapShareEnabled,
      userSharePercent: userCapSharePercent,
    };

    // Per-user opt-in: a finished dictation is sent after a short cancellable delay.
    r.config({
      keys: {
        sendAfterDictation: createUserConfig("boolean", {
          default: false,
          write: access.roles(...callerRoles),
        }),
      },
    });

    // Per-user opt-in: shows the hands-free button (listen, send, read the answer aloud, repeat).
    r.config({
      keys: {
        handsFree: createUserConfig("boolean", {
          default: false,
          write: access.roles(...callerRoles),
        }),
      },
    });

    r.entity(aiAgentTurnEntity);
    r.entity(aiAgentToolCallEntity);
    r.entity(permissionEntity);
    r.entity(conversationEntity);

    // Power the permissions/admin screens (screens.ts), not the agent's own
    // tool catalog — expose: false opts them out explicitly.
    r.queryHandler(
      defineEntityListHandler(TURN_ENTITY_NAME, aiAgentTurnEntity, {
        ...adminAccess,
        agent: { expose: false },
      }),
    );
    r.queryHandler(
      defineEntityListHandler(TOOL_CALL_ENTITY_NAME, aiAgentToolCallEntity, {
        ...adminAccess,
        agent: { expose: false },
      }),
    );
    r.queryHandler(
      defineEntityListHandler(AI_AGENT_PERMISSION_ENTITY_NAME, permissionEntity, {
        ...callerAccess,
        agent: { expose: false },
      }),
    );

    // Filtering to the caller's own conversations happens in SQL via CONVERSATION_ROW_ACCESS.
    r.queryHandler(
      defineEntityListHandler(CONVERSATION_ENTITY_NAME, conversationEntity, {
        ...callerAccess,
        agent: { expose: false },
      }),
    );
    r.queryHandler(buildConversationTurnsHandler(callerAccess));
    r.queryHandler(buildBackgroundPreparedHandler(callerAccess));
    r.writeHandler(buildRenameConversationHandler(callerAccess));

    const denyQns = options.denyQns ?? [];
    const resolveToolCallNotes = chainedToolCallNotes(
      options.resolveToolCallNotes,
      templateToolCallNotes,
    );

    r.writeHandler(
      buildApproveHandler(
        modeConfigKey,
        capConfigKeys,
        denyQns,
        callerAccess,
        options.referenceLabelFields,
      ),
    );
    r.writeHandler(buildRejectHandler(callerAccess));
    r.writeHandler(buildReopenHandler(callerAccess, resolveToolCallNotes));
    r.writeHandler(buildSetPermissionHandler(denyQns, callerAccess, adminRoles));
    r.writeHandler(
      buildApproveAlwaysHandler(
        modeConfigKey,
        capConfigKeys,
        denyQns,
        callerAccess,
        options.referenceLabelFields,
      ),
    );
    r.writeHandler(buildTranscribeHandler(transcribeAccess));
    r.writeHandler(buildLiveTranscriptionStartHandler(callerAccess));
    r.writeHandler(buildLiveTranscriptionReserveHandler(callerAccess));
    r.writeHandler(buildLiveTranscriptionBookHandler(callerAccess));
    r.webSocketRoute(buildLiveTranscriptionRoute());
    r.writeHandler(buildSpeakHandler(callerAccess));
    r.queryHandler(buildSlashCommandsHandler(slashCommands, modeConfigKey, denyQns, callerAccess));

    // Client-facing: no Vorlesen button without a resolvable speech provider.
    r.queryHandler({
      name: "speech-policy",
      schema: z.object({}),
      ...callerAccess,
      agent: { expose: false },
      handler: async (event, ctx): Promise<{ readonly enabled: boolean }> => {
        try {
          await createSpeechProviderForTenant(ctx, event.user.tenantId, SPEECH_POLICY_QN);
          return { enabled: true };
        } catch (err) {
          // Only a tenant gap hides the button; a deployment fault must stay loud.
          if (isTenantSetupGap(err)) return { enabled: false };
          throw err;
        }
      },
    });

    // Client-facing: no mic button without a resolvable transcribe provider; `streaming` switches
    // the mic to live dictation.
    r.queryHandler({
      name: "transcribe-policy",
      schema: z.object({}),
      ...transcribeAccess,
      agent: { expose: false },
      handler: async (
        event,
        ctx,
      ): Promise<{ readonly enabled: boolean; readonly streaming: boolean }> => {
        try {
          await createTranscribeProviderForTenant(ctx, event.user.tenantId, TRANSCRIBE_POLICY_QN);
        } catch (err) {
          // Only a tenant gap hides the button; a deployment fault must stay loud.
          if (isTenantSetupGap(err)) return { enabled: false, streaming: false };
          throw err;
        }
        // Live dictation is registered for callerAccess only; a transcribe-only role records.
        if (!hasAccess(event.user, callerAccess.access)) return { enabled: true, streaming: false };
        try {
          await createStreamingTranscribeProviderForTenant(
            ctx,
            event.user.tenantId,
            TRANSCRIBE_POLICY_QN,
          );
        } catch (err) {
          if (isTenantSetupGap(err) || isStreamingNotSupported(err)) {
            return { enabled: true, streaming: false };
          }
          // The factory checks the streaming capability before the budget, so a 429 here means
          // the model streams; the start handler reports the exhausted budget to the user.
          if (err instanceof CapExceededError) return { enabled: true, streaming: true };
          throw err;
        }
        return { enabled: true, streaming: true };
      },
    });

    // Composer-facing: lets the web layer render the upload zone (accepted
    // types/sizes, budget) without hardcoding attachments.ts' constants, and
    // tells it outright when the opt-in feature isn't mounted or no
    // `ctx.files` provider is configured — enabled stays false either way.
    r.queryHandler({
      name: "attachment-policy",
      schema: z.object({}),
      ...callerAccess,
      agent: { expose: false },
      handler: async (event, ctx): Promise<AttachmentPolicy> => {
        const attachmentsMounted =
          ctx.registry.features.has(AI_AGENT_ATTACHMENTS_FEATURE_NAME) &&
          ctx.services.files !== undefined;
        // A tenant that hasn't picked a provider yet still has the add-on
        // "enabled" (mounted + files configured) but nothing it can
        // currently accept — degrade to an empty effective list instead of
        // surfacing createLLMProviderForTenant's UnconfiguredError (or the
        // UnprocessableError of an unusable platform connection) as a query failure.
        let types: AttachmentPolicy["types"] = [];
        if (attachmentsMounted) {
          try {
            const { provider } = await resolveAgentPromptAndProvider(
              ctx,
              event.user.tenantId,
              ATTACHMENT_POLICY_QN,
              "image",
            );
            types = effectiveAttachmentTypes(
              provider.capabilities.inputMimeTypes,
              new Set(listIngestibleMimeTypes(ctx.registry)),
              new Set(listToolReadableMimeTypes(ctx.registry)),
            );
          } catch (error) {
            if (!isTenantSetupGap(error)) throw error;
            types = [];
          }
        }
        return {
          enabled: attachmentsMounted,
          types,
          maxAttachmentsPerConversation: MAX_ATTACHMENTS_PER_CONVERSATION,
          maxBytesPerConversation: MAX_ATTACHMENT_BYTES_PER_CONVERSATION,
        };
      },
    });

    // Composer status target while an ingest-delivery attachment is
    // "reading", refreshed by the extract's write — restricted to the caller's OWN attachments
    // (`loadAttachmentSummariesByIds` + the authorId filter below): a
    // requested id the caller doesn't own is silently absent from the
    // response, never a distinguishable 403 (same non-enumeration posture as
    // `resolveNewAttachments`'s "not found" for a foreign id).
    r.queryHandler({
      name: "attachment-status",
      // Both belong to features an app may leave out.
      liveIfMounted: [ATTACHMENT_ENTITY_NAME, documentExtractEntity.name],
      schema: z.object({ attachmentIds: z.array(z.uuid()).max(MAX_ATTACHMENTS_PER_CONVERSATION) }),
      ...callerAccess,
      agent: { expose: false },
      handler: async (
        event,
        ctx,
      ): Promise<{ readonly entries: readonly AttachmentStatusEntry[] }> => {
        if (event.payload.attachmentIds.length === 0) return { entries: [] };
        const rows = await loadAttachmentSummariesByIds(
          ctx.db,
          ctx.registry,
          event.payload.attachmentIds,
        );
        const ownRows = rows.filter((row) => row.authorId === event.user.id);
        if (ownRows.length === 0) return { entries: [] };

        let providerInputMimeTypes: readonly ContentInputMimeType[] = [];
        try {
          const { provider } = await resolveAgentPromptAndProvider(
            ctx,
            event.user.tenantId,
            ATTACHMENT_STATUS_QN,
            "image",
          );
          providerInputMimeTypes = provider.capabilities.inputMimeTypes;
        } catch (error) {
          if (!isTenantSetupGap(error)) throw error;
          providerInputMimeTypes = [];
        }
        const ingestibleMimeTypes = new Set(listIngestibleMimeTypes(ctx.registry));

        const toolReadableMimeTypes = new Set(listToolReadableMimeTypes(ctx.registry));

        const entries: AttachmentStatusEntry[] = [];
        for (const row of ownRows) {
          const mimeType = row.mimeType as AttachmentRef["mimeType"]; // @cast-boundary db-row
          const delivery = resolveAttachmentDelivery({
            mimeType,
            providerInputMimeTypes,
            ingestibleMimeTypes,
            toolReadableMimeTypes,
          });
          if (delivery === undefined) {
            entries.push({ id: row.id, delivery: "unsupported", state: "failed" });
            continue;
          }
          if (delivery === "native" || delivery === "tool") {
            entries.push({ id: row.id, delivery, state: "ready" });
            continue;
          }
          const readiness = await resolveIngestReadiness(ctx.db, ctx.registry, event.user, row.id);
          entries.push({
            id: row.id,
            delivery,
            state: readiness.state,
            ...(readiness.error && { error: readiness.error }),
          });
        }
        return { entries };
      },
    });

    r.streamHandler(
      buildStreamTurnHandler({
        modeConfigKey,
        capConfigKeys,
        denyQns,
        tokenMeterCapName: options.tokenMeterCapName,
        callerAccess,
        resolveAppContext: options.resolveAppContext,
        resolveToolCallNotes,
        referenceLabelFields: options.referenceLabelFields,
        slashCommands,
      }),
    );

    r.screen({ ...myPermissionsScreen, access: { roles: callerRoles } });
    r.screen({ ...setMyPermissionScreen, access: { roles: callerRoles } });
    r.screen({ ...permissionsScreen, access: { roles: adminRoles } });
    r.screen({ ...setTenantPermissionScreen, access: { roles: adminRoles } });

    // No `workspaces` self-assignment: consuming apps wire their own
    // workspace ids via that workspace's `nav: [...]` list (admin-shell
    // pattern) — a hardcoded workspace QN here fails boot elsewhere.
    r.nav({
      id: "my-permissions",
      label: "ai-agent:nav.myPermissions",
      icon: "key",
      screen: "ai-agent:screen:my-permissions",
      order: 40,
    });
    r.nav({
      id: "permissions",
      label: "ai-agent:nav.permissions",
      icon: "shield",
      screen: "ai-agent:screen:permissions",
      order: 50,
    });

    // Rides on the feature's exports so module-level `runBackgroundAgentTurn` finds it from the registry.
    return {
      [BACKGROUND_TURN_RUNNER_EXPORT]: createBackgroundTurnRunner({
        modeConfigKey,
        capConfigKeys,
        denyQns,
        tokenMeterCapName: options.tokenMeterCapName,
        resolveToolCallNotes,
        referenceLabelFields: options.referenceLabelFields,
        callerAccess,
        resolveAppContext: options.resolveAppContext,
      }),
    };
  });
}
