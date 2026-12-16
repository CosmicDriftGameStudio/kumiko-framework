// cap-overview — read-only tier/cap-usage visibility per tenant.
//
// **What this feature does:**
//   1. tenant-caps:list query + tenant-cap-list screen — SystemAdmin-only
//      platform-wide table of every tenant's tier, billing status, and
//      usage against a configurable set of caps.
//   2. caps:usage query + my-caps / platform-tenant-caps dashboards —
//      per-tenant usage cards. Tenant admins see their own
//      tenant (`usageVisibleTo` widens it); SystemAdmin can additionally view any tenant via `tenantId`.
//
// **What this feature does NOT do:**
//   - No writes. Reads tier-engine's read_tier_assignments, billing-
//     foundation's read_subscriptions, tenant's read_tenants, plus
//     app-owned usage tables via the caller-supplied `CapSpec` callbacks.
//   - No nav wiring — a separate cut adds `r.nav(...)` entries.
//
// **Boot-Dependencies:** tenant, tier-engine, billing-foundation.
import {
  bootRuleError,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { tierTenantRestrictionsFromFeature } from "../tier-engine/index.ts";
import { resolveCapUsageRoles } from "./access.ts";
import { CAP_OVERVIEW_BOOT_RULES } from "./boot-rules.ts";
import { createCapsUsageQuery } from "./handlers/caps-usage.query.ts";
import { createTenantCapsListQuery } from "./handlers/tenant-caps-list.query.ts";
import { tenantOptionsQuery } from "./handlers/tenant-options.query.ts";
import { CAP_OVERVIEW_I18N } from "./i18n.ts";
import {
  createMyCapsScreen,
  createTenantCapListScreen,
  platformTenantCapsScreen,
} from "./screens.ts";
import type { CapSpec, TierBinding } from "./types.ts";
import { CAP_OVERVIEW_FEATURE } from "./web/constants.ts";

export type CreateCapOverviewOptions = {
  readonly caps: readonly CapSpec[];
  /** Caps shown as columns on the platform-wide tenant-cap-list screen.
   *  Defaults to the first three caps when omitted. */
  readonly listCaps?: readonly string[];
  /** Options for the tenant-cap-list tier facet. Omitted → no facet — the
   *  engine itself carries no enumerated tier vocabulary to derive one
   *  from (see screens.ts doc). "Filter by tier" was explicitly requested;
   *  omitting `tiers` silently drops that filter, not a supported default. */
  readonly tiers?: readonly string[];
  /** Roles that may read their own tenant's usage (`caps:usage` + the my-caps
   *  screen). Defaults to the admin roles (TenantAdmin, Admin, SystemAdmin);
   *  list "User"/"Editor" to show usage to regular members. Built-in roles only. */
  readonly usageVisibleTo?: readonly string[];
  /** The `tierTenantRestrictions` and `defaultTier` of the tier-engine: a stored tier a tenant
   *  may not hold is shown and limited as the `defaultTier`. */
  readonly tierBinding?: TierBinding;
};

export function createCapOverviewFeature(opts: CreateCapOverviewOptions): FeatureDefinition {
  if (opts.caps.length === 0) {
    throw bootRuleError(CAP_OVERVIEW_BOOT_RULES.emptyCaps, {
      message: "createCapOverviewFeature: `caps` must not be empty.",
    });
  }
  const usageRoles = resolveCapUsageRoles(opts.usageVisibleTo);
  const capIds = new Set(opts.caps.map((cap) => cap.id));
  const listCaps = opts.listCaps ?? opts.caps.slice(0, 3).map((cap) => cap.id);
  for (const id of listCaps) {
    if (!capIds.has(id)) {
      throw bootRuleError(CAP_OVERVIEW_BOOT_RULES.unknownListCap, {
        message: `createCapOverviewFeature: listCaps references unknown cap id "${id}" — known ids: ${[...capIds].join(", ")}`,
      });
    }
  }

  return defineFeature(CAP_OVERVIEW_FEATURE, (r) => {
    r.describe(
      "Read-only visibility into per-tenant tier assignment and cap usage. SystemAdmin gets a platform-wide tenant list with usage bars; tenant admins (or the roles in `usageVisibleTo`) get their own tenant's usage as dashboard cards. Reads tier-engine, billing-foundation, and tenant data plus app-owned usage tables via caller-supplied CapSpec callbacks — never writes.",
    );
    r.uiHints({
      displayLabel: "Cap Overview · Tier & Usage Visibility",
      category: "operations",
      recommended: false,
    });
    r.systemScope();
    r.requires({ features: ["tenant"] });
    r.requires({ features: ["tier-engine"] });
    r.requires({ features: ["billing-foundation"] });

    // Without the binding a tenant holding a reserved tier would keep its limits here while the feature gate already refuses it.
    r.bootCheck(({ features }) => {
      const tierEngine = features.find((feature) => feature.name === "tier-engine");
      const restricted =
        tierEngine !== undefined && tierTenantRestrictionsFromFeature(tierEngine) !== undefined;
      if (restricted && opts.tierBinding === undefined) {
        throw bootRuleError(CAP_OVERVIEW_BOOT_RULES.tierBindingMissing, {
          message:
            "cap-overview is mounted next to a tier-engine with tierTenantRestrictions but without a tierBinding, so it would show and limit reserved tiers for tenants that may not hold them.",
        });
      }
    });

    r.queryHandler(createTenantCapsListQuery(opts.caps, listCaps, opts.tierBinding));
    r.queryHandler(createCapsUsageQuery(opts.caps, usageRoles, opts.tierBinding));
    r.queryHandler(tenantOptionsQuery);

    r.screen(createTenantCapListScreen(opts.caps, listCaps, opts.tiers));
    r.screen(createMyCapsScreen(usageRoles));
    r.screen(platformTenantCapsScreen);

    r.translations({ keys: CAP_OVERVIEW_I18N });
  });
}
