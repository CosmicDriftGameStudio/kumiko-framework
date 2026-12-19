// Karin Vogel works in two administrations; the second one holds a lease a mail link points to.

import { seedAdmin } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { countRowsForTenant } from "../db/queries/row-counts";
import { leaseExecutor } from "../features/rental/lease-support";
import { LINKED_LEASE, LINKED_PASSWORD, LINKED_PERSON, LINKED_TENANTS } from "./auth-constants";

export const seedLinkedTenant: SeedFn = async (stack) => {
  const memberships = [LINKED_TENANTS.first, LINKED_TENANTS.second].map((tenant) => ({
    ...tenant,
    tenantId: tenant.tenantId as TenantId,
    roles: ["TenantAdmin"],
  }));
  const person = await seedAdmin(stack.db, {
    email: LINKED_PERSON.email,
    password: LINKED_PASSWORD,
    displayName: LINKED_PERSON.name,
    emailVerified: true,
    memberships,
  });
  const tenantId = LINKED_TENANTS.second.tenantId as TenantId;
  if ((await countRowsForTenant(stack.db, "read_ui_walkthrough_leases", tenantId)) > 0) return;

  const user: SessionUser = {
    id: person.id as SessionUser["id"],
    tenantId,
    roles: ["TenantAdmin"],
  };
  const result = await leaseExecutor.create(
    {
      mieter: LINKED_LEASE.mieter,
      einheit: "WE 2, 1. OG",
      liegenschaft: LINKED_LEASE.liegenschaft,
      beginn: "2025-03-01",
      status: "active",
      grundmiete: { amount: 87000, currency: "EUR" },
      kuendigungsfrist: "3 Monate",
      zahltag: 3,
    },
    user,
    createTenantDb({ db: stack.db, tenantId }),
  );
  if (!result.isSuccess) throw new Error("seed linked-tenant lease failed");
};
