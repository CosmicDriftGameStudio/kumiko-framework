import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { isRowDeliveredTo } from "../api.ts";
import { deliverableTextBlockContent } from "../stored-template-body.ts";
import { type TemplateResourceRow, templateResourcesTable } from "../table.ts";
import { deliveryPolicyOf } from "../template-delivery-policy.ts";
import type { TemplateEditPolicy } from "../template-edit-policy.ts";
import { TEXT_BLOCK_KIND } from "../web/constants.ts";
import { isCodeManagedTextBlock } from "./template-gates.ts";

// Public read of a single text-block by (tenantId, slug, locale). Anonymous
// must be listed explicitly — `openToAll` alone is auth-only (regression
// guard). The kind is pinned to `text-block` and takes no parameter: mail
// templates and AI prompts live in the same table and must not be readable
// without a session. Collections of any other kind go through
// `collection-item`, which is admin-only by its access rule rather than by a
// branch in here.
//
// Tenant scope defaults to query.user.tenantId (an anonymous context resolves
// to SYSTEM_TENANT_ID or the host-resolved tenant, depending on app setup).
// Optional tenantIdOverride (SystemAdmin only, enforced by the dispatcher)
// narrows the read to SYSTEM_TENANT_ID. Any other tenant is refused by the
// schema: a tenant-scoped read reaches only the own tenant plus SYSTEM, so a
// foreign id would silently fall back to that scope.
export function makeBySlugQuery(policy: TemplateEditPolicy) {
  return defineQueryHandler({
    name: "by-slug",
    schema: z.object({
      slug: z.string().min(1).max(80),
      locale: z.string().min(2).max(8),
      /** Narrows the read to the SYSTEM reference rows — SystemAdmin only. */
      tenantIdOverride: z.literal(SYSTEM_TENANT_ID).optional(),
    }),
    access: { roles: ["anonymous"], anySignedIn: true },
    rateLimit: { per: "ip+handler", limit: 60, windowSeconds: 60 },
    description:
      "Reads one text-block of a tenant by slug and locale together with its body and format; it is pinned to the text-block kind so mail templates and AI prompts in the same table stay unreachable through this anonymous-capable path.",
    handler: async (query, ctx) => {
      const override = query.payload.tenantIdOverride;
      const tenantId = override ?? query.user.tenantId;
      const row = await fetchOne<TemplateResourceRow>(ctx.db, templateResourcesTable, {
        tenantId,
        slug: query.payload.slug,
        kind: TEXT_BLOCK_KIND,
        locale: query.payload.locale,
      });

      if (!row) return null;
      if (!(await isRowDeliveredTo(ctx.db, deliveryPolicyOf(ctx.registry), query.user, row))) {
        return null;
      }
      return {
        slug: row.slug,
        locale: row.locale,
        title: row.title,
        content: deliverableTextBlockContent(row),
        contentFormat: row.contentFormat,
        folder: row.folder,
        modifiedAt: row.modifiedAt,
        codeManaged: isCodeManagedTextBlock(policy, row),
      };
    },
  });
}
