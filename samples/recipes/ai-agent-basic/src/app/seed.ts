import {
  TemplateResolverHandlers,
  TemplateResolverQueries,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import { type SessionUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { seedCompanyProfile } from "../company-profile.ts";
import { seedTenantAgentPermissions } from "../tenant-permissions.ts";
import {
  PDF_DOCUMENT_KIND,
  TICKET_PDF_BUNDLES,
  TICKET_SUMMARY_SLUG,
} from "../ticket-summary-template.ts";
import {
  SERVICE_DESK_TENANT_ID,
  SERVICE_DESK_TICKET_SUBJECTS,
  ticketNumberAt,
} from "./constants.ts";

const ADMIN: SessionUser = {
  ...TestUsers.admin,
  tenantId: SERVICE_DESK_TENANT_ID,
  roles: ["Admin", "TenantAdmin"],
};

// The bundles carry the letterhead logo, and system-template files are stored in the system tenant's file space.
const SYSTEM_ADMIN: SessionUser = { ...TestUsers.systemAdmin, tenantId: SYSTEM_TENANT_ID };

export const seedServiceDesk: SeedFn = async (stack) => {
  await seedTenantAgentPermissions((qn, payload) => stack.http.writeOk(qn, payload, ADMIN));

  // import-bundle-system overwrites the system rows (new version each call), so it runs only while they are missing.
  const systemDocuments = await stack.http.queryOk<readonly { slug: string }[]>(
    TemplateResolverQueries.list,
    { kind: PDF_DOCUMENT_KIND },
    SYSTEM_ADMIN,
  );
  if (!systemDocuments.some(({ slug }) => slug === TICKET_SUMMARY_SLUG)) {
    await seedCompanyProfile((qn, payload) => stack.http.writeOk(qn, payload, ADMIN));
    for (const bundle of TICKET_PDF_BUNDLES) {
      await stack.http.writeOk(
        TemplateResolverHandlers.importBundleSystem,
        { bundle },
        SYSTEM_ADMIN,
      );
    }
  }

  const existing = await stack.http.queryOk<{ rows: readonly unknown[] }>(
    "service-desk:query:ticket:list",
    { limit: 10 },
    ADMIN,
  );
  if (existing.rows.length > 0) return;

  for (const [index, subject] of SERVICE_DESK_TICKET_SUBJECTS.entries()) {
    await stack.http.writeOk(
      "service-desk:write:ticket:create",
      {
        subject,
        number: ticketNumberAt(index),
        customerEmail: "customer@example.com",
        status: "open",
      },
      ADMIN,
    );
  }
};
