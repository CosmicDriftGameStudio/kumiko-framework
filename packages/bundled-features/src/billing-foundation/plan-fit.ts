// Checks a plan tier against the tenant's current stock (rows counted live), so the plans
// query, start-plan-checkout and switch-plan refuse the same tiers. Internal except
// `defineBillingPlanFit`.

import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext, Registry } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { createDeclaredI18n, type DeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { countedSetKey, type StockCapSpec } from "../cap-counter/index.ts";
import type { BillingPlanCatalog, BillingPlanFit, BillingPlanFitCheck } from "./types.ts";

export const PLAN_DOES_NOT_FIT_CODE = "plan_does_not_fit";
const BLOCKED_REASON_KEY = "billing-foundation.plans.blockedByStockCap";
const PLAN_DOES_NOT_FIT_KEY = "billing-foundation.errors.planDoesNotFit";

/** Binds the app's per-tier caps to the `StockCapSpec`s its write guards already use; the
 *  catalog's `fit` takes the result. */
export function defineBillingPlanFit<TCaps>(input: {
  readonly capsForTier: (tier: string) => TCaps;
  readonly stockCaps: readonly StockCapSpec<TCaps>[];
}): BillingPlanFit {
  return (tier) => {
    const caps = input.capsForTier(tier);
    return input.stockCaps.map((spec) => ({
      table: spec.table,
      field: spec.field,
      ...(spec.label !== undefined && { label: spec.label }),
      limit: spec.limit(caps),
      ...(spec.where !== undefined && { where: spec.where }),
    }));
  };
}

// Counting only needs a tenant db, so a savepoint handle can stand in for the handler's own.
type PlanFitContext = Pick<HandlerContext, "registry" | "locale"> & { readonly db: TenantDb };

type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

// The registry is immutable after boot, so the declared translations are collected once per
// registry, not on every plans query, checkout and switch.
const declaredI18nByRegistry = new WeakMap<Registry, DeclaredI18n>();

export function translatorFor(registry: Registry, locale: string): Translate {
  let declared = declaredI18nByRegistry.get(registry);
  if (declared === undefined) {
    declared = createDeclaredI18n(registry);
    declaredI18nByRegistry.set(registry, declared);
  }
  const i18n = declared;
  return (key, params) => i18n.t(key, locale, params);
}

export type PlanShortfall = {
  readonly used: number;
  readonly limit: number;
  readonly label: string;
};

// table/where come from the stock spec, not the tier, so each stock is counted once and the
// tiers differ only in `limit`. A tenant holding exactly the limit still fits; only rows
// above it block the plan.
async function shortfallsByTier(
  ctx: PlanFitContext,
  fit: BillingPlanFit,
  translate: Translate,
  tiers: readonly string[],
): Promise<ReadonlyMap<string, readonly PlanShortfall[]>> {
  const result = new Map<string, readonly PlanShortfall[]>();
  const checksByTier = tiers.map((tier) => fit(tier));
  // Keyed by counted set, not by position: a hand-written `fit` may list different checks per tier.
  const distinctChecks = new Map<string, BillingPlanFitCheck>();
  for (const check of checksByTier.flat()) {
    const key = countedSetKey(check);
    if (!distinctChecks.has(key)) distinctChecks.set(key, check);
  }
  const used = new Map(
    await Promise.all(
      [...distinctChecks].map(
        async ([key, check]) =>
          [
            key,
            await ctx.db.count(check.table, { ...check.where, tenantId: ctx.db.tenantId }),
          ] as const,
      ),
    ),
  );
  tiers.forEach((tier, tierIndex) => {
    const shortfalls: PlanShortfall[] = [];
    (checksByTier[tierIndex] ?? []).forEach((check) => {
      const count = used.get(countedSetKey(check)) ?? 0;
      if (count > check.limit) {
        // An unknown key comes back unchanged, so a spec without a translation shows its field name.
        shortfalls.push({
          used: count,
          limit: check.limit,
          label: translate(check.label ?? check.field),
        });
      }
    });
    if (shortfalls.length > 0) result.set(tier, shortfalls);
  });
  return result;
}

/** Shortfalls per blocked tier; tiers that fit, and the tenant's current tier, have no entry. */
export async function blockedTiersWithShortfalls(
  ctx: HandlerContext,
  catalog: Pick<BillingPlanCatalog, "fit" | "plans">,
  currentTier: string,
): Promise<ReadonlyMap<string, readonly PlanShortfall[]>> {
  const { fit } = catalog;
  if (fit === undefined) return new Map();
  return shortfallsByTier(
    ctx,
    fit,
    translatorFor(ctx.registry, ctx.locale),
    catalog.plans.filter((tier) => tier !== currentTier),
  );
}

/** How far the tenant's stock exceeds the limits of a tier it is already on (a plan switch
 *  applied by the provider is not refused here). Live, so it empties once the stock shrinks.
 *  Tiers outside `catalog.plans` have no defined limits and report none. */
export async function currentTierShortfalls(
  ctx: PlanFitContext,
  catalog: Pick<BillingPlanCatalog, "fit" | "plans">,
  tier: string,
): Promise<readonly PlanShortfall[]> {
  const { fit } = catalog;
  if (fit === undefined || !catalog.plans.includes(tier)) return [];
  const shortfalls = await shortfallsByTier(ctx, fit, translatorFor(ctx.registry, ctx.locale), [
    tier,
  ]);
  return shortfalls.get(tier) ?? [];
}

export function overLimitReasonsOf(
  ctx: HandlerContext,
  shortfalls: readonly PlanShortfall[],
): readonly string[] {
  const translate = translatorFor(ctx.registry, ctx.locale);
  return shortfalls.map((shortfall) => translate(BLOCKED_REASON_KEY, shortfall));
}

/** Reasons per blocked tier; tiers that fit, and the tenant's current tier, have no entry. */
export async function blockedReasonsByTier(
  ctx: HandlerContext,
  catalog: Pick<BillingPlanCatalog, "fit" | "plans">,
  currentTier: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const translate = translatorFor(ctx.registry, ctx.locale);
  const blocked = await blockedTiersWithShortfalls(ctx, catalog, currentTier);
  return new Map(
    [...blocked].map(([tier, shortfalls]) => [
      tier,
      shortfalls.map((shortfall) => translate(BLOCKED_REASON_KEY, shortfall)),
    ]),
  );
}

export function planDoesNotFitError(
  tier: string,
  shortfalls: readonly PlanShortfall[],
): UnprocessableError {
  const first = shortfalls[0];
  return new UnprocessableError(PLAN_DOES_NOT_FIT_CODE, {
    i18nKey: PLAN_DOES_NOT_FIT_KEY,
    ...(first !== undefined && { i18nParams: first }),
    message: `billing-foundation: tier "${tier}" does not fit the tenant's current stock${
      first === undefined ? "" : ` (${first.used} of ${first.limit} ${first.label})`
    }`,
    details: { tier, shortfalls },
  });
}

export async function assertPlanFits(
  ctx: HandlerContext,
  catalog: Pick<BillingPlanCatalog, "fit">,
  tier: string,
): Promise<void> {
  if (catalog.fit === undefined) return;
  const shortfalls = (
    await shortfallsByTier(ctx, catalog.fit, translatorFor(ctx.registry, ctx.locale), [tier])
  ).get(tier);
  if (shortfalls !== undefined) throw planDoesNotFitError(tier, shortfalls);
}
