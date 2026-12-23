// Generic Stripe/PayPal-webhook → tier-engine sync route. Extracted from the
// near-identical webhook-route.ts app copies in show-pony and publicstatus — the
// only per-app variables were the TierName union/default, so it is now a factory
// parameter.

import {
  isTierAssignmentSource,
  TIER_ENGINE_FEATURE,
  TIER_NOT_ALLOWED_FOR_TENANT,
  type TierAssignmentSource,
  TierAssignmentSources,
  TierEngineHandlers,
  TierEngineQueries,
  tierAssignmentAggregateId,
} from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import type {
  ExtraRouteDefinition,
  SignatureExtraRouteDeps,
} from "@cosmicdrift/kumiko-framework/api";
import {
  defineFeature,
  type FeatureDefinition,
  SYSTEM_ROLE,
  type TenantId,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { errorKindOf } from "../shared/index.ts";
import { subscriptionAggregateId } from "./aggregate-id.ts";
import {
  INVOICE_PAID_EVENT_QN,
  INVOICE_PAYMENT_FAILED_EVENT_QN,
  SUBSCRIPTION_CANCELED_EVENT_QN,
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_QN,
} from "./events.ts";
import type { PaymentEvent, SubscriptionEvent } from "./types.ts";
import {
  BILLING_FOUNDATION_FEATURE,
  SubscriptionFoundationQueries,
  SubscriptionStatuses,
} from "./web/constants.ts";
import { createSubscriptionWebhookRoute } from "./webhook-handler.ts";

const SUBSCRIPTION_TIER_SYNC_FEATURE = "subscription-tier-sync";
const SYNC_TIER_HANDLER_QN = `${SUBSCRIPTION_TIER_SYNC_FEATURE}:write:sync-tier`;
// Every event that can change the subscription's effective tier.
const TIER_RELEVANT_EVENT_QNS = [
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_QN,
  SUBSCRIPTION_CANCELED_EVENT_QN,
  INVOICE_PAID_EVENT_QN,
  INVOICE_PAYMENT_FAILED_EVENT_QN,
] as const;

// Outside /api — signature routes carry their own auth (verify()) and are
// not JWT-guarded, so provider dashboards (Stripe, PayPal, ...) point here.
export const SUBSCRIPTION_WEBHOOK_PATH = "/webhooks/subscription/:providerName";

// No db/tierAssignmentTable dep: extraRoutes are built before buildServer
// exists (no db at construction time), and handlers never see a raw db
// escape hatch either — the sync reads and writes exclusively through
// dispatchSystemQuery/dispatchSystemWrite in afterDispatch below.
export type SubscriptionTierSyncDeps<TTier extends string> = {
  readonly isTierName: (value: string) => value is TTier;
  readonly defaultTier: TTier;
  // "log" (default): sync failure only warns, the webhook still reports
  // success — right when the caller has no idempotent retry to lean on.
  // "fail-webhook": sync failure fails the webhook response too, so an
  // idempotent caller (e.g. Stripe, whose retry re-runs the already-committed
  // primary write as a no-op) gets a second attempt at the sync step itself.
  readonly onSyncError?: "log" | "fail-webhook";
  /** Runs after every webhook whose sync succeeded, also when the tier stayed the same
   *  (`changed: false`). Not called when the tenant has no subscription yet, when a
   *  manual grant was kept, or when the sync failed. A throw counts as a sync failure
   *  and follows `onSyncError`. */
  readonly afterSync?: (result: TierSyncResult<TTier>) => Promise<void>;
};

export type TierSyncResult<TTier extends string> = {
  readonly tenantId: TenantId;
  /** The tier the subscription yields. */
  readonly tier: TTier;
  /** True when this sync created or updated the tenant's tier assignment. */
  readonly changed: boolean;
  readonly event: SubscriptionEvent | PaymentEvent;
};

type SyncDispatch = Pick<SignatureExtraRouteDeps, "dispatchSystemQuery" | "dispatchSystemWrite">;
type SyncError = { code: string; message: string };
type SyncOutcome<TTier extends string> =
  | { readonly error: SyncError }
  | {
      readonly error: null;
      readonly applied?: { readonly tier: TTier; readonly changed: boolean };
    };

// A manual grant that differs from what billing would assign is reported with this
// code but never fails the webhook: a provider retry cannot resolve it.
export const TIER_SYNC_MANUAL_GRANT_SKIPPED = "tier_sync_manual_grant_skipped";
// Same for a tier the tier-engine binds to other tenants (`tierTenantRestrictions`): a retry
// cannot lift the binding either.
export const TIER_SYNC_TIER_RESTRICTED = "tier_sync_tier_restricted";

const isSkippedSyncCode = (code: string): boolean =>
  code === TIER_SYNC_MANUAL_GRANT_SKIPPED || code === TIER_SYNC_TIER_RESTRICTED;

const hasRestrictionReason = (details: unknown): boolean =>
  isPlainObject(details) && details["reason"] === TIER_NOT_ALLOWED_FOR_TENANT;

export function effectiveTierFromSubscription<TTier extends string>(
  status: string | undefined,
  tier: string | undefined,
  isTierName: (value: string) => value is TTier,
  defaultTier: TTier,
): TTier {
  const usable = status === SubscriptionStatuses.active || status === SubscriptionStatuses.trialing;
  return usable && typeof tier === "string" && isTierName(tier) ? tier : defaultTier;
}

// Narrows an unknown dispatchSystemQuery result to its `{ rows }` list
// shape without an unchecked cast — a query returning something else
// (handler bug, or the handlerQn resolving to a non-list query) fails
// loudly instead of crashing on `.find` against `undefined`.
function asRows(result: unknown): ReadonlyArray<Record<string, unknown>> {
  if (isPlainObject(result) && Array.isArray(result["rows"])) {
    return result["rows"];
  }
  throw new Error("expected a { rows: [...] } list-query result");
}

type ExistingTierAssignment = {
  readonly id: string;
  readonly version: number;
  readonly tier: unknown;
  readonly source: TierAssignmentSource | null;
};

function findTierAssignment(
  rows: ReadonlyArray<Record<string, unknown>>,
  tenantId: TenantId,
): ExistingTierAssignment | undefined {
  const row = rows.find((candidate) => candidate["tenantId"] === tenantId);
  if (!row || typeof row["id"] !== "string" || typeof row["version"] !== "number") {
    return undefined;
  }
  const source = row["source"];
  return {
    id: row["id"],
    version: row["version"],
    tier: row["tier"],
    source: isTierAssignmentSource(source) ? source : null,
  };
}

// Undefined while the tenant has no subscription: there is nothing to sync from.
async function readEffectiveTier<TTier extends string>(
  { isTierName, defaultTier }: SubscriptionTierSyncDeps<TTier>,
  tenantId: TenantId,
  routeDeps: SyncDispatch,
): Promise<TTier | undefined> {
  const subscriptionId = subscriptionAggregateId(tenantId);
  const rows = asRows(
    await routeDeps.dispatchSystemQuery({
      handlerQn: SubscriptionFoundationQueries.listSubscriptions,
      payload: {},
      tenantId,
    }),
  );
  const sub = rows.find((row) => row["id"] === subscriptionId);
  if (!sub) return undefined;
  return effectiveTierFromSubscription(
    typeof sub["status"] === "string" ? sub["status"] : undefined,
    typeof sub["tier"] === "string" ? sub["tier"] : undefined,
    isTierName,
    defaultTier,
  );
}

function createOrUpdateAssignment(
  tenantId: TenantId,
  routeDeps: SyncDispatch,
  assignment: ExistingTierAssignment | undefined,
  tier: string,
) {
  const source = TierAssignmentSources.billing;
  if (!assignment) {
    return routeDeps.dispatchSystemWrite({
      handlerQn: TierEngineHandlers.create,
      payload: { id: tierAssignmentAggregateId(tenantId), tier, source },
      tenantId,
    });
  }
  return routeDeps.dispatchSystemWrite({
    handlerQn: TierEngineHandlers.update,
    payload: { id: assignment.id, version: assignment.version, changes: { tier, source } },
    tenantId,
  });
}

function rejectedWrite(
  error: { readonly code?: string; readonly details?: unknown } | undefined,
  action: string,
  tier: string,
): SyncError {
  if (hasRestrictionReason(error?.details)) {
    return {
      code: TIER_SYNC_TIER_RESTRICTED,
      message: `tier "${tier}" is bound to other tenants and was not assigned to this tenant`,
    };
  }
  return {
    code: "tier_sync_failed",
    message: `tier-engine ${action} "${tier}" failed: ${error?.code ?? "unknown"}`,
  };
}

async function applySubscriptionTier<TTier extends string>(
  deps: SubscriptionTierSyncDeps<TTier>,
  tenantId: TenantId,
  routeDeps: SyncDispatch,
  afterVersionConflict: boolean,
): Promise<SyncOutcome<TTier>> {
  const effective = await readEffectiveTier(deps, tenantId, routeDeps);
  if (effective === undefined) return { error: null };

  const assignmentRows = asRows(
    await routeDeps.dispatchSystemQuery({
      handlerQn: TierEngineQueries.list,
      payload: {},
      tenantId,
    }),
  );
  const assignment = findTierAssignment(assignmentRows, tenantId);
  if (assignment?.tier === effective) {
    return { error: null, applied: { tier: effective, changed: false } };
  }
  if (assignment?.source === TierAssignmentSources.manual) {
    return {
      error: {
        code: TIER_SYNC_MANUAL_GRANT_SKIPPED,
        message: `manual tier grant "${String(assignment.tier)}" kept although the subscription yields "${effective}"`,
      },
    };
  }

  const written = await createOrUpdateAssignment(tenantId, routeDeps, assignment, effective);
  if (written.isSuccess) return { error: null, applied: { tier: effective, changed: true } };
  if (written.error?.code === VERSION_CONFLICT_CODE && !afterVersionConflict) {
    return runTierSync(deps, tenantId, routeDeps, true);
  }
  return {
    error: rejectedWrite(written.error, assignment ? "update to" : "create with", effective),
  };
}

// Two syncs of one tenant can run at once: the webhook's own sync and the event job, or the
// jobs of two subscription events. A version_conflict on the assignment write means the other
// one wrote first; one fresh read decides again (unchanged, manual grant kept, or a write on
// the current version). This is optimistic concurrency, not a retry of a failed call.
async function runTierSync<TTier extends string>(
  deps: SubscriptionTierSyncDeps<TTier>,
  tenantId: TenantId,
  routeDeps: SyncDispatch,
  afterVersionConflict = false,
): Promise<SyncOutcome<TTier>> {
  try {
    return await applySubscriptionTier(deps, tenantId, routeDeps, afterVersionConflict);
  } catch (error) {
    // dispatchSystemQuery throws (AccessDenied/NotFound/Validation) rather
    // than returning an error envelope — e.g. a consumer that mounts
    // billing-foundation without tier-engine. Surface it the same way as
    // a failed dispatchSystemWrite instead of letting it bubble into the
    // webhook response as an unhandled 500.
    return {
      error: { code: "tier_sync_failed", message: `tier sync threw ${errorKindOf(error)}` },
    };
  }
}

export function createSubscriptionTierSync<TTier extends string>(
  deps: SubscriptionTierSyncDeps<TTier>,
) {
  async function syncTierFromSubscription(
    tenantId: TenantId,
    routeDeps: SyncDispatch,
  ): Promise<SyncError | null> {
    return (await runTierSync(deps, tenantId, routeDeps)).error;
  }

  async function syncAndNotify(
    tenantId: TenantId,
    event: SubscriptionEvent | PaymentEvent,
    routeDeps: SyncDispatch,
  ): Promise<SyncError | null> {
    const outcome = await runTierSync(deps, tenantId, routeDeps);
    if (outcome.error !== null || outcome.applied === undefined || !deps.afterSync) {
      return outcome.error;
    }
    try {
      await deps.afterSync({ tenantId, event, ...outcome.applied });
      return null;
    } catch (error) {
      return {
        code: "tier_sync_after_hook_failed",
        message: `afterSync threw ${errorKindOf(error)}`,
      };
    }
  }

  function createFeature(): FeatureDefinition {
    return defineFeature(SUBSCRIPTION_TIER_SYNC_FEATURE, (r) => {
      r.describe(
        "Keeps the tenant's tier-engine assignment in line with its subscription. An event-triggered job on the five subscription events runs the tier sync through `subscription-tier-sync:write:sync-tier`, so a change from a webhook and one found by the daily `sync-subscriptions` drift sync both reach the tier-engine. A manual tier grant is kept. Mounted by the `billing` boot option; apps that call `createSubscriptionTierSync()` themselves add `createFeature()` next to `createWebhookRoute()`.",
      );
      r.requires({ features: [BILLING_FOUNDATION_FEATURE, TIER_ENGINE_FEATURE] });
      r.writeHandler({
        name: "sync-tier",
        agent: { expose: false },
        schema: z.object({}).strict(),
        access: { roles: [SYSTEM_ROLE] },
        handler: async (event, ctx) => {
          // ctx is already scoped to the tenant, so the adapter ignores the tenantId argument.
          const outcome = await runTierSync(deps, event.user.tenantId, {
            dispatchSystemQuery: ({ handlerQn, payload }) => ctx.dispatch.query(handlerQn, payload),
            dispatchSystemWrite: ({ handlerQn, payload }) => ctx.dispatch.write(handlerQn, payload),
          });
          if (outcome.error !== null) {
            if (isSkippedSyncCode(outcome.error.code)) {
              ctx.obs.log.warn(`[subscription-tier-sync] ${outcome.error.message}`);
              return {
                isSuccess: true as const,
                data: { skipped: outcome.error.code },
              };
            }
            throw new InternalError({
              message: `${outcome.error.code}: ${outcome.error.message}`,
            });
          }
          return {
            isSuccess: true as const,
            data: outcome.applied ?? { tier: null, changed: false },
          };
        },
      });
      r.job({
        name: "sync-tier",
        trigger: { on: TIER_RELEVANT_EVENT_QNS },
        runIn: "worker",
        handler: async (_payload, ctx) => {
          const result = await ctx.dispatch.write(SYNC_TIER_HANDLER_QN, {});
          if (!result.isSuccess) {
            throw new Error(`${SYNC_TIER_HANDLER_QN} failed: ${JSON.stringify(result.error)}`);
          }
        },
      });
    });
  }

  // `path` must keep the `:providerName` param the webhook route resolves the provider from.
  // The webhook keeps its synchronous sync for `fail-webhook` and `afterSync`; the job then
  // finds nothing to change.
  function createWebhookRoute(options: { readonly path?: string } = {}): ExtraRouteDefinition {
    return createSubscriptionWebhookRoute({
      path: options.path ?? SUBSCRIPTION_WEBHOOK_PATH,
      afterDispatch: async (
        dispatched: WriteResult,
        tenantId,
        routeDeps,
        event,
      ): Promise<WriteResult> => {
        const syncError = await syncAndNotify(tenantId, event, routeDeps);
        if (syncError) {
          // biome-ignore lint/suspicious/noConsole: operator visibility for a post-commit sync failure
          console.warn(
            `[subscription-tier-sync] tier sync for tenant ${tenantId} after successful webhook write: ${syncError.code} ${syncError.message}`,
          );
          if (deps.onSyncError === "fail-webhook" && !isSkippedSyncCode(syncError.code)) {
            return {
              isSuccess: false,
              error: {
                code: syncError.code,
                httpStatus: 500,
                i18nKey: "errors.subscriptionTierSyncFailed",
                message: syncError.message,
              },
            };
          }
        }
        return dispatched;
      },
    });
  }

  return { createFeature, createWebhookRoute, syncTierFromSubscription, syncAndNotify };
}
