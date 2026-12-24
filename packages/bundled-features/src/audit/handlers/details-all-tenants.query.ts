// One audit event of any tenant by its event-store id, for the all-tenants log's detail screen.

import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { auditEventIdSchema, createEntityNounKeyResolver, loadAuditEvent } from "./audit-events.ts";
import { createAuditPayloadFilter } from "./audit-payload-visibility.ts";
import { allTenantsCondition, assertMayReadAllTenants } from "./resolve-audit-tenant.ts";

export const detailsAllTenantsQuery = defineQueryHandler({
  name: "details-all-tenants",
  description:
    "Returns one audit-trail event of any tenant by its event-store id, with full payload, metadata and tenantId; SystemAdmin only, system-tenant events are not included.",
  schema: z.object({ id: auditEventIdSchema }),
  access: { roles: access.systemAdmin },
  systemScope: true,
  handler: async (query, ctx) => {
    assertMayReadAllTenants(query.user);
    const db = ctx.systemDb.acknowledgeCrossTenant(
      "SystemAdmin reads one audit event of any tenant",
    );
    return loadAuditEvent(
      db,
      { tenantId: allTenantsCondition(undefined), id: BigInt(query.payload.id) },
      createEntityNounKeyResolver(ctx.registry),
      createAuditPayloadFilter(ctx.registry, query.user),
      { registry: ctx.registry, tenantId: query.user.tenantId, user: query.user },
    );
  },
});
