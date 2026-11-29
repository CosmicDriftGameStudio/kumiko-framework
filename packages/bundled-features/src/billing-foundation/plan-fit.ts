// Checks a plan tier against the tenant's current stock (rows counted live), so the plans
// query, start-plan-checkout and switch-plan refuse the same tiers. Internal except
// `defineBillingPlanFit`.

import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import type { StockCapSpec } from "../cap-counter/index.ts";
import type { BillingPlanCatalog, BillingPlanFit } from "./types.ts";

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

type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

function translatorFor(ctx: HandlerContext): Translate {
  const i18n = createDeclaredI18n(ctx.registry);
  return (key, params) => i18n.t(key, ctx.locale, params);
}

type PlanShortfall = {
  readonly used: number;
  readonly limit: number;
  readonly label: string;
};

// A tenant holding exactly the limit still fits; only rows above it block the plan.
async function planShortfalls(
  ctx: HandlerContext,
  fit: BillingPlanFit,
  translate: Translate,
  tier: string,
): Promise<readonly PlanShortfall[]> {
  const shortfalls: PlanShortfall[] = [];
  for (const check of fit(tier)) {
    const used = await ctx.db.count(check.table, { ...check.where, tenantId: ctx.db.tenantId });
    if (used > check.limit) {
      // An unknown key comes back unchanged, so a spec without a translation shows its field name.
      shortfalls.push({
        used,
        limit: check.limit,
        label: translate(check.label ?? check.field),
      });
    }
  }
  return shortfalls;
}

/** Reasons per blocked tier; tiers that fit, and the tenant's current tier, have no entry. */
export async function blockedReasonsByTier(
  ctx: HandlerContext,
  catalog: Pick<BillingPlanCatalog, "fit" | "plans">,
  currentTier: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const reasons = new Map<string, readonly string[]>();
  const { fit } = catalog;
  if (fit === undefined) return reasons;
  const translate = translatorFor(ctx);
  for (const tier of catalog.plans) {
    if (tier === currentTier) continue;
    const shortfalls = await planShortfalls(ctx, fit, translate, tier);
    if (shortfalls.length > 0) {
      reasons.set(
        tier,
        shortfalls.map((shortfall) => translate(BLOCKED_REASON_KEY, shortfall)),
      );
    }
  }
  return reasons;
}

export async function assertPlanFits(
  ctx: HandlerContext,
  catalog: Pick<BillingPlanCatalog, "fit">,
  tier: string,
): Promise<void> {
  if (catalog.fit === undefined) return;
  const shortfalls = await planShortfalls(ctx, catalog.fit, translatorFor(ctx), tier);
  const [first] = shortfalls;
  if (first === undefined) return;
  throw new UnprocessableError(PLAN_DOES_NOT_FIT_CODE, {
    i18nKey: PLAN_DOES_NOT_FIT_KEY,
    i18nParams: first,
    message: `billing-foundation: tier "${tier}" does not fit the tenant's current stock (${first.used} of ${first.limit} ${first.label})`,
    details: { tier, shortfalls },
  });
}
