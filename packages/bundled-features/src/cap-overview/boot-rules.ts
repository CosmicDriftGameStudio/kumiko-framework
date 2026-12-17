import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const CAP_OVERVIEW_BOOT_RULES = {
  emptyCaps: {
    id: "cap-overview/empty-caps",
    summary: "createCapOverviewFeature receives at least one cap.",
    fix: "Pass a non-empty caps list.",
  },
  unknownListCap: {
    id: "cap-overview/unknown-list-cap",
    summary: "listCaps only references cap ids declared in caps.",
    fix: "Use ids from caps in listCaps.",
  },
  tierBindingMissing: {
    id: "cap-overview/tier-binding-missing",
    summary: "cap-overview next to a tier-engine with tierTenantRestrictions gets a tierBinding.",
    fix: "Pass tierBinding: { restrictions, defaultTier } with the same values as createTierEngineFeature.",
  },
} as const satisfies BootRuleTable;
