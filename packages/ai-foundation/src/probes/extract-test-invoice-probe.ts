import { CAP_COUNTER_FEATURE } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  type FeatureRegistrar,
  type ProbeContext,
  ProbeFailure,
  type ProbeVerdict,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { modelScopeFor } from "../connections/catalog.ts";
import { llmPlugins } from "../connections/plugins.ts";
import { resolveConnection } from "../connections/resolver.ts";
import { createLLMProviderForTenant } from "../factory.ts";
import type { FEATURE_NAME } from "../foundation-options.ts";
import { availabilityReasonOf, unprocessableReasonOf } from "../providers/availability.ts";
import { isPlatformBudgetError } from "../providers/platform-metering.ts";
import type { LLMProvider } from "../providers/types.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { modelForConnection, standardChoice } from "../standard-choice.ts";
import { AI_PROBE_KEYS } from "./i18n.ts";
import { connectionCtxOf, providerCtxOf } from "./probe-connection-ctx.ts";
import { isTestInvoiceAnswer, TEST_INVOICE_PROMPT, TEST_INVOICE_TEXT } from "./test-invoice.ts";

const HANDLER_NAME = "ai-foundation:probe:extract-test-invoice";
const EXTRACTION_TIMEOUT_MS = 60_000;
const MAX_ANSWER_TOKENS = 1000;

// One real text call. The tenant's own connection books nothing; the operator key goes through the
// provider factory, metered and recorded like a real call, and is skipped where cap-counter is absent.
export function registerExtractTestInvoiceProbe(r: FeatureRegistrar<typeof FEATURE_NAME>): void {
  r.probe({
    name: "ai-extract-test-invoice",
    scope: "tenant",
    cost: "paid",
    area: AI_PROBE_KEYS.area,
    label: AI_PROBE_KEYS.extractLabel,
    timeoutMs: EXTRACTION_TIMEOUT_MS,
    run: async (ctx) => {
      const connectionCtx = connectionCtxOf(ctx);
      const choice = await standardChoice(connectionCtx, ctx.tenantId, HANDLER_NAME, "text");
      if (choice.connection === undefined) {
        return { status: "skipped", message: { key: AI_PROBE_KEYS.extractNotConfigured } };
      }
      if (choice.onPlatform) return extractOnOperatorKey(ctx);
      const resolved = await resolveConnection(connectionCtx, ctx.tenantId, choice.connection);
      if (resolved.route.source === "system") return extractOnOperatorKey(ctx);
      const plugin = llmPlugins(ctx.registry).get(resolved.adapter);
      if (plugin === undefined) throw new ProbeFailure({ key: AI_PROBE_KEYS.noProvider });
      const scope = await modelScopeFor(connectionCtx, ctx.tenantId, resolved.connectionId);
      const model = await modelForConnection(connectionCtx, plugin, scope, choice);
      if (model === undefined) throw new ProbeFailure({ key: AI_PROBE_KEYS.modelNotChosen });
      const provider = await plugin.build(
        connectionCtx,
        ctx.tenantId,
        { model, connectionId: resolved.connectionId },
        resolved.route,
      );
      return readTestInvoice(provider);
    },
  });
}

async function extractOnOperatorKey(ctx: ProbeContext): Promise<ProbeVerdict> {
  if (!ctx.registry.features.has(CAP_COUNTER_FEATURE)) {
    return { status: "skipped", message: { key: AI_PROBE_KEYS.extractUnmetered } };
  }
  try {
    const provider = await createLLMProviderForTenant(
      providerCtxOf(ctx),
      ctx.tenantId,
      HANDLER_NAME,
    );
    return await readTestInvoice(provider);
  } catch (err) {
    throw probeFailureOf(err);
  }
}

async function readTestInvoice(provider: LLMProvider): Promise<ProbeVerdict> {
  const answer = await provider.chat({
    cacheable: [],
    messages: [{ role: "user", content: `${TEST_INVOICE_PROMPT}\n\n${TEST_INVOICE_TEXT}` }],
    maxTokens: MAX_ANSWER_TOKENS,
  });
  if (!isTestInvoiceAnswer(answer.text)) {
    throw new ProbeFailure({ key: AI_PROBE_KEYS.extractMismatch });
  }
  return { status: "ok", message: { key: AI_PROBE_KEYS.extractOk } };
}

// The run only shows ProbeFailure texts; the refusals a real call reports get their own wording.
function probeFailureOf(err: unknown): unknown {
  if (err instanceof ProbeFailure) return err;
  if (isPlatformBudgetError(err)) return new ProbeFailure({ key: err.i18nKey });
  if (
    err instanceof UnprocessableError &&
    unprocessableReasonOf(err) === AiFoundationReasons.unknownModel
  ) {
    return new ProbeFailure({ key: AI_PROBE_KEYS.modelGone });
  }
  switch (availabilityReasonOf(err)) {
    case "noModelSelected":
      return new ProbeFailure({ key: AI_PROBE_KEYS.modelNotChosen });
    case "noProviderCapable":
      return new ProbeFailure({ key: AI_PROBE_KEYS.noProvider });
    case "modelNotAllowed":
      return new ProbeFailure({ key: AI_PROBE_KEYS.notInTier });
    default:
      return err;
  }
}
