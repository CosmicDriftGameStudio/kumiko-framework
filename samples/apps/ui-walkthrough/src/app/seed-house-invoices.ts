// The two people of the removed-files walkthrough; the spec creates their invoices itself.

import { seedAdmin } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { INVOICE_ADMIN, INVOICE_CLERK, INVOICE_PASSWORD, INVOICE_TENANT } from "./auth-constants";

export const seedHouseInvoicePeople: SeedFn = async (stack) => {
  for (const [person, role] of [
    [INVOICE_CLERK, "User"],
    [INVOICE_ADMIN, "TenantAdmin"],
  ] as const) {
    await seedAdmin(stack.db, {
      email: person.email,
      password: INVOICE_PASSWORD,
      displayName: person.name,
      emailVerified: true,
      memberships: [
        { ...INVOICE_TENANT, tenantId: INVOICE_TENANT.tenantId as TenantId, roles: [role] },
      ],
    });
  }
};
