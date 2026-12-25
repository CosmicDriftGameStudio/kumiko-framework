import {
  type FeatureRegistrar,
  ProbeFailure,
  type ProbeTarget,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { modalityOfCapability } from "../connections/capability-filter.ts";
import { fetchListing } from "../connections/catalog.ts";
import {
  llmPlugins,
  type ProviderModelSurface,
  speechPlugins,
  transcribePlugins,
} from "../connections/plugins.ts";
import { type ConnectionCtx, resolveConnection } from "../connections/resolver.ts";
import type { FEATURE_NAME } from "../foundation-options.ts";
import { assertModelAllowedOnPlatformKey } from "../foundation-options.ts";
import { unprocessableReasonOf } from "../providers/availability.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { modelForConnection, readSetting, standardChoice } from "../standard-choice.ts";
import {
  AI_CAPABILITIES,
  type AiCapability,
  type AiModality,
  isAiCapability,
  STANDARD_MODELS_SCREEN_ID,
} from "../web.ts";
import { AI_PROBE_KEYS, standardModelTargetKey } from "./i18n.ts";
import { throwOnListingError } from "./listing-outcome.ts";
import { connectionCtxOf } from "./probe-connection-ctx.ts";

const HANDLER_NAME = "ai-foundation:probe:standard-models";

type ModelSurface = Pick<ProviderModelSurface<unknown>, "capabilitiesFor" | "defaultModel">;

function modelSurfaceFor(
  registry: Registry,
  capability: AiCapability,
  adapter: string,
): ModelSurface | undefined {
  switch (capability) {
    case "text":
    case "image":
      return llmPlugins(registry).get(adapter);
    case "transcription":
      return transcribePlugins(registry).get(adapter);
    case "speech":
      return speechPlugins(registry).get(adapter);
  }
}

export function registerStandardModelProbe(r: FeatureRegistrar<typeof FEATURE_NAME>): void {
  r.probe({
    name: "ai-standard-models",
    scope: "tenant",
    cost: "free",
    area: AI_PROBE_KEYS.area,
    label: AI_PROBE_KEYS.standardModelsLabel,
    fixScreen: `ai-foundation:screen:${STANDARD_MODELS_SCREEN_ID}`,
    // Image falls back to text without an own connection; that fallback is the text row, not a second one.
    targets: async (ctx) => {
      const connectionCtx = connectionCtxOf(ctx);
      const targets: ProbeTarget[] = [];
      for (const capability of AI_CAPABILITIES) {
        const own = await readSetting(connectionCtx, HANDLER_NAME, `${capability}Connection`);
        if (own !== undefined) {
          targets.push({ id: capability, label: { key: standardModelTargetKey(capability) } });
        }
      }
      return targets;
    },
    run: async (ctx, target) => {
      if (target === undefined || !isAiCapability(target.id)) {
        throw new Error("ai-standard-models probe runs per capability");
      }
      const connectionCtx = connectionCtxOf(ctx);
      const choice = await standardChoice(connectionCtx, ctx.tenantId, HANDLER_NAME, target.id);
      if (choice.connection === undefined) {
        throw new ProbeFailure({ key: AI_PROBE_KEYS.modelNotChosen });
      }
      const resolved = await resolveConnection(connectionCtx, ctx.tenantId, choice.connection);
      const plugin = modelSurfaceFor(ctx.registry, target.id, resolved.adapter);
      if (plugin === undefined) throw new ProbeFailure({ key: AI_PROBE_KEYS.noProvider });
      // Same fallback as a real call: a tenant that picked no model gets the plugin's default.
      const listing = throwOnListingError(
        ctx,
        await fetchListing(connectionCtx, ctx.tenantId, choice.connection),
      );
      const catalog = listing.status === "connected" ? listing.models : undefined;
      const scope = { tenantId: ctx.tenantId, connectionId: resolved.connectionId, catalog };
      const model = await modelForConnection(connectionCtx, plugin, scope, choice);
      if (model === undefined) throw new ProbeFailure({ key: AI_PROBE_KEYS.modelNotChosen });
      const known = await plugin.capabilitiesFor(connectionCtx, scope, model);
      if (known === undefined) throw new ProbeFailure({ key: AI_PROBE_KEYS.modelGone });
      if (resolved.route.source === "system") {
        await requireModelInTier(
          connectionCtx,
          ctx.tenantId,
          modalityOfCapability(target.id),
          model,
        );
      }
      return { status: "ok", message: { key: AI_PROBE_KEYS.modelAvailable } };
    },
  });
}

async function requireModelInTier(
  ctx: ConnectionCtx,
  tenantId: string,
  modality: AiModality,
  model: string,
): Promise<void> {
  try {
    await assertModelAllowedOnPlatformKey(ctx, tenantId, modality, model);
  } catch (err) {
    if (
      err instanceof UnprocessableError &&
      unprocessableReasonOf(err) === AiFoundationReasons.modelNotAllowedOnPlatformKey
    ) {
      throw new ProbeFailure({ key: AI_PROBE_KEYS.notInTier });
    }
    throw err;
  }
}
