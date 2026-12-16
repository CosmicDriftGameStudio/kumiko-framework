// The Lindner tenant of the live-changes e2e: two people in one office and a believable portfolio.
// Specs create and change their own rows on top of this base; it is never edited by a spec.

import { seedAdmin } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { countRowsForTenant } from "../db/queries/row-counts";
import { leaseExecutor } from "../features/rental/lease-support";
import { LIVE_CLERK, LIVE_MANAGER, LIVE_PASSWORD, LIVE_TENANT } from "./auth-constants";

type PortfolioLease = {
  readonly mieter: string;
  readonly einheit: string;
  readonly liegenschaft: string;
  readonly beginn: string;
  readonly miete: number;
  readonly ende?: string;
};

const PORTFOLIO: readonly PortfolioLease[] = [
  {
    mieter: "Familie Yilmaz",
    einheit: "WE 3, 2. OG links",
    liegenschaft: "Kastanienallee 12",
    beginn: "2025-04-01",
    miete: 890,
  },
  {
    mieter: "Dr. Katrin Neumann",
    einheit: "WE 1, EG",
    liegenschaft: "Kastanienallee 12",
    beginn: "2024-09-01",
    miete: 1040,
  },
  {
    mieter: "Bäckerei Vogt GmbH",
    einheit: "Laden EG",
    liegenschaft: "Hauptstraße 8",
    beginn: "2023-07-01",
    miete: 1650,
  },
  {
    mieter: "Henrik Sørensen",
    einheit: "WE 7, DG",
    liegenschaft: "Lindenhof 4",
    beginn: "2024-02-01",
    miete: 960,
  },
  {
    mieter: "Petra Wendt",
    einheit: "WE 2, 1. OG",
    liegenschaft: "Lindenhof 4",
    beginn: "2022-11-01",
    miete: 845,
  },
  {
    mieter: "Autohaus Brandl KG",
    einheit: "Stellplätze 1 bis 6",
    liegenschaft: "Hafenstraße 31",
    beginn: "2021-05-01",
    miete: 720,
  },
  {
    mieter: "Familie Kowalski",
    einheit: "WE 5, 3. OG",
    liegenschaft: "Lindenhof 4",
    beginn: "2020-03-01",
    ende: "2025-12-31",
    miete: 780,
  },
];

export const seedLiveChanges: SeedFn = async (stack) => {
  const tenantId = LIVE_TENANT.tenantId as TenantId;
  const memberships = [{ ...LIVE_TENANT, tenantId, roles: ["TenantAdmin"] }];
  const manager = await seedAdmin(stack.db, {
    email: LIVE_MANAGER.email,
    password: LIVE_PASSWORD,
    displayName: LIVE_MANAGER.name,
    emailVerified: true,
    memberships,
  });
  await seedAdmin(stack.db, {
    email: LIVE_CLERK.email,
    password: LIVE_PASSWORD,
    displayName: LIVE_CLERK.name,
    emailVerified: true,
    memberships,
  });
  if ((await countRowsForTenant(stack.db, "read_ui_walkthrough_leases", tenantId)) > 0) return;

  const db = createTenantDb({ db: stack.db, tenantId });
  const user: SessionUser = {
    id: manager.id as SessionUser["id"],
    tenantId,
    roles: ["TenantAdmin"],
  };
  for (const lease of PORTFOLIO) {
    const result = await leaseExecutor.create(
      {
        mieter: lease.mieter,
        einheit: lease.einheit,
        liegenschaft: lease.liegenschaft,
        beginn: lease.beginn,
        ...(lease.ende !== undefined && { ende: lease.ende }),
        status: lease.ende === undefined ? "active" : "terminated",
        grundmiete: { amount: lease.miete * 100, currency: "EUR" },
        kuendigungsfrist: "3 Monate",
        zahltag: 3,
      },
      user,
      db,
    );
    if (!result.isSuccess) throw new Error(`seed lease "${lease.mieter}" failed`);
  }
};
