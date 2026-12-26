import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { CapLimitContext } from "../cap-counter/index.ts";
import { isTierAllowedForTenant, type TierTenantRestrictions } from "../tier-engine/index.ts";

/** "cents" are EUR minor units and always render as a euro amount (e.g. "12,34 €"); caps in another
 *  currency are not supported. */
export type CapUnit = "count" | "mb" | "tokens" | "cents";

// Closed vocabulary for the dashboard cards' icon chip — cap-cards-panel.tsx
// holds the matching lucide-react lookup. Small on purpose (YAGNI): extend
// both together when a cap needs a shape not covered here.
export type CapIconKey =
  "file" | "hash" | "database" | "users" | "mail" | "gauge" | "layers" | "chart";

// What a limit sees besides the tier: the target tenant, the same db `usage` gets (app-owned rows
// such as booked add-ons are read from it, filtered by tenantId), and the target tenant's config.
export type CapSpecLimitContext = CapLimitContext & {
  readonly tenantId: TenantId;
  readonly db: TenantDb;
};

export type CapSpecLimitTenant = Omit<CapSpecLimitContext, "db"> & { readonly tier: string };

// Consumer-owned cap definition. caps:usage hands `usage` and `limit` a tenant-mode TenantDb scoped
// to the target tenant, without unsafeRaw; tenant-caps:list hands every callback the unfiltered
// system-mode TenantDb, so callbacks still filter their own tables by tenantId.
export type CapSpec = {
  readonly id: string;
  readonly label: string;
  // `null` = unlimited (a pure usage meter: counted but never capped).
  // `<= 0` = not part of this tier — existing, unchanged meaning (usage-math.ts).
  // Resolved per (cap, tenant), so a list of N tenants calls it N times; a limit that reads
  // app rows from `context.db` should also provide `limitBatch` for the list.
  readonly limit: (
    tier: string,
    context: CapSpecLimitContext,
  ) => number | null | Promise<number | null>;
  // Batched `limit` for the tenant-caps:list screen: called once per cap with the page's
  // tenants. Optional: falls back to per-tenant `limit()`. A tenant absent from the returned
  // map counts as unlimited (`null`).
  readonly limitBatch?: (
    tenants: readonly CapSpecLimitTenant[],
    db: TenantDb,
  ) => Promise<ReadonlyMap<TenantId, number | null>>;
  // `null` means "no measurement exists yet for this cap" (not "0 used") —
  // callers that haven't wired up instrumentation return null instead of a
  // number they don't actually have.
  readonly usage: (db: TenantDb, tenantId: TenantId) => Promise<number | null>;
  // Batched usage lookup for the tenant-caps:list screen — called once per
  // cap with the current page's tenant ids instead of once per (cap, row).
  // Optional: falls back to per-row `usage()` when absent. A tenant absent
  // from the returned map still means 0 (unchanged) — only an explicit
  // `null` value means "not measured".
  readonly usageBatch?: (
    db: TenantDb,
    tenantIds: readonly TenantId[],
  ) => Promise<Map<TenantId, number | null>>;
  /** Entities and live sources `usage` and `limit` read: open usage cards refetch when one changes.
   *  Names the app did not register are skipped. Omitted: the card shows the value from page load. */
  readonly liveIfMounted?: readonly string[];
  readonly unit?: CapUnit;
  /** `false` shows the counter only: the limit is not sent to the client; enforcement stays with cap-counter. Default true. */
  readonly showLimit?: boolean;
  /** Icon chip on the dashboard cards. Optional — omitted renders the card
   *  without an icon, same as before this field existed. */
  readonly icon?: CapIconKey;
  /** Icon-chip accent — same raw-CSS-value contract as DashboardStatPanel's
   *  `accentColor` (packages/types/src/screen.ts): a theme token
   *  (`var(--color-status-ok)`), not a literal palette hex. Optional. */
  readonly accentColor?: string;
  /** Line under the card value, e.g. "Plan {tier}": an i18n key (a missing key shows as written) the client translates with `{ tier }`. */
  readonly subLabel?: string;
  /** Display names per tier code, e.g. `{ pro: "Professional" }`. caps:usage passes the entry as `{tierLabel}` next to `{tier}` in `subLabelParams`; a tier without an entry falls back to its code. Literal text: the server does not translate it. */
  readonly tierLabels?: Readonly<Record<string, string>>;
};

export type CapUsageTone = "default" | "warn" | "danger";

export type CapUsage = {
  // `null` means not measured yet — `fraction`/`tone` stay non-nullable
  // (0 / "default") so no consumer needs null-arithmetic to render.
  readonly used: number | null;
  // `limit: null` means unlimited — a pure usage meter with no cap to hit.
  readonly limit: number | null;
  readonly fraction: number;
  readonly unit?: CapUnit;
};

export type CapUsageWithMeta = CapUsage & {
  readonly id: string;
  readonly label: string;
  readonly tone: CapUsageTone;
  readonly percent: number | null;
  readonly icon?: CapIconKey;
  readonly accentColor?: string;
  readonly subLabel?: string;
  /** Values for the placeholders of `subLabel`. */
  readonly subLabelParams?: Readonly<Record<string, string>>;
};

export type TierBinding = {
  readonly restrictions: TierTenantRestrictions;
  readonly defaultTier: string;
};

/** A stored tier the tenant may not hold counts as the default tier. */
export function boundTier(
  binding: TierBinding | undefined,
  tenantId: string,
  tier: string,
): string {
  return binding === undefined || isTierAllowedForTenant(binding.restrictions, tenantId, tier)
    ? tier
    : binding.defaultTier;
}
