// Server + client i18n for the tier-admin actionForm. Single source of
// truth: r.translations({ keys: TIER_ENGINE_I18N }) registers these
// server-side, web/client-plugin derives the client-side locale bundle
// from the same map so the two can't drift. No renderer import here: the
// server feature loads this file, and the renderer is .tsx that non-JSX
// server projects (runProdApp consumers) cannot typecheck.

type LocalizedString = { readonly en: string };

export const TIER_ENGINE_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:tier-admin.title": { en: "Assign tier manually" },
  "tier-admin.screen.subtitle": {
    en: "Assign a tier to a tenant as a manual grant, without a purchase.",
  },
  "tier-admin.explainer": {
    en: "Grant a tenant a tier without a purchase. The grant is marked as “manual” and a later billing sync won't overwrite it.",
  },
  "tier-admin.error.noTiers": {
    en: "This app has no TierMap configured — there are no assignable tiers.",
  },
  "tier-admin.error.tierNotAllowedForTenant": {
    en: "This tier is reserved for specific tenants and cannot be assigned to this tenant.",
  },
  "tier-engine:entity:__action-form__:field:tenantId": { en: "Tenant" },
  "tier-engine:entity:__action-form__:field:tier": { en: "New tier" },
  "tier-admin.submit": { en: "Assign tier" },
  "tier-admin.success": { en: "Tier assigned: {tenantId} → {tier}" },
};
