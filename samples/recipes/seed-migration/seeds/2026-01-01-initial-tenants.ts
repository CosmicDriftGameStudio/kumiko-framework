// Initial seed: create demo tenants.
//
// Note: in real apps "initial tenants" would probably not be implemented as a
// seed migration but as `r.config({seeds})` or `auth.admin`
// config — those run idempotently on every boot. Here it is shown as a
// seed migration to demonstrate the pattern.
//
// Pattern: every seed migration works write-only via `systemWriteAs`
// so everything is persisted as an event stream. Read-only lookups
// (find*) on the context or directly via ctx.db.

import type { SeedMigration } from "@cosmicdrift/kumiko-framework/es-ops";

export default {
  description: "initial demo tenants (alice-corp, beta-inc)",
  run: async (ctx) => {
    // Checked per tenant: writes made before a failure stay saved, and the
    // next boot runs this file again.
    const existing = await ctx.findTenants();
    for (const tenant of [
      { name: "Alice Corp", key: "alice-corp" },
      { name: "Beta Inc", key: "beta-inc" },
    ]) {
      if (existing.some(({ tenantKey }) => tenantKey === tenant.key)) continue;
      await ctx.systemWriteAs("tenant:write:create", tenant);
    }
  },
} satisfies SeedMigration;
