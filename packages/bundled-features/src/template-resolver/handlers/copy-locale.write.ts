import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  defineWriteHandler,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  NotFoundError,
  ValidationError,
  VersionConflictError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { requireForTenant } from "../../shared/index.ts";
import { type LinkedResourceEntry, parseLinkedResourceEntries } from "../linked-resources.ts";
import type { PrepareContext } from "../store-template-resource.ts";
import { type TemplateResourceRow, templateResourcesTable } from "../table.ts";
import { toWorkingRow, type WorkingRow } from "../template-draft.ts";
import {
  refuseTemplateEdit,
  type TemplateEditPolicy,
  templateEditAccess,
} from "../template-edit-policy.ts";
import {
  createLinkedResourceCopies,
  prepareLinkedResourceCopiesBeforeTransaction,
} from "../template-resource-copies.ts";
import { attachTemplateResources } from "../template-resources.ts";
import { resolveTemplateVariables } from "../template-validation.ts";
import { CONTENT_FORMATS, type ContentFormat } from "../web/constants.ts";
import { TemplateResolverErrors } from "../web/qualified-names.ts";
import { targetExistsIssue } from "./bundle-import.ts";
import { kindSchema, localeSchema, templateSlugSchema } from "./shared.ts";
import { parseStoredJson, storedRecord } from "./template-gates.ts";
import {
  refuseSystemOnlyTenantOverride,
  refuseTenantScopeUnderSystemTenant,
  writeTemplateRow,
} from "./template-write.ts";

type CopyScope = "tenant" | "system";
type WriteCtx = PrepareContext;

function readDbFor(ctx: WriteCtx, scope: CopyScope) {
  return scope === "system" ? requireForTenant(ctx, SYSTEM_TENANT_ID).db : ctx.db;
}

// A tenant copy may start from the system default; a system copy only from system rows.
async function findCopySource(
  ctx: WriteCtx,
  where: {
    scope: CopyScope;
    tenantId: string;
    slug: string;
    kind: string;
    locale: string;
  },
) {
  const { scope, tenantId, slug, kind, locale } = where;
  const readDb = readDbFor(ctx, scope);
  const own = await fetchOne<TemplateResourceRow>(readDb, templateResourcesTable, {
    tenantId,
    slug,
    kind,
    locale,
  });
  // An archived tenant row is not an active source: the system default applies instead.
  if (scope === "system" || (own && own.status !== "archived")) return own;
  return fetchOne<TemplateResourceRow>(readDb, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug,
    kind,
    locale,
    status: "active",
  });
}

const copyLocaleSchema = z.object({
  slug: templateSlugSchema,
  kind: kindSchema,
  fromLocale: localeSchema,
  toLocale: localeSchema,
  overwrite: z.boolean().default(false),
  /** "system" copies between system-default rows; SystemAdmin only. */
  scope: z.enum(["tenant", "system"]).default("tenant"),
});

type CopyRequest = {
  readonly scope: CopyScope;
  readonly tenantId: TenantId;
  readonly source: WorkingRow;
  readonly contentFormat: ContentFormat;
  readonly sourceResources: Readonly<Record<string, LinkedResourceEntry>>;
  // A system source's files belong to the system tenant: the tenant gets its own copies so
  // previews, exports and the tenant's override keep working independent of the system row.
  readonly sourceIsForeign: boolean;
};

// Runs before the upload (reject early, store nothing) and again in the transaction on the fresh rows.
async function checkCopyRequest(
  ctx: WriteCtx,
  policy: TemplateEditPolicy,
  event: {
    readonly user: SessionUser;
    readonly payload: z.infer<typeof copyLocaleSchema>;
  },
): Promise<WriteResult<CopyRequest>> {
  const { slug, kind, fromLocale, toLocale, overwrite, scope } = event.payload;
  if (scope === "system" && !event.user.roles.includes("SystemAdmin")) {
    return writeFailure(
      new AccessDeniedError({
        i18nKey: "errors.access.denied",
        details: { reason: TemplateResolverErrors.systemAdminRequired },
      }),
    );
  }
  const tenantId = scope === "system" ? SYSTEM_TENANT_ID : event.user.tenantId;
  const refused =
    (scope === "tenant" ? refuseTemplateEdit(policy, event.user, { slug, kind }) : null) ??
    refuseTenantScopeUnderSystemTenant(scope, tenantId) ??
    refuseSystemOnlyTenantOverride(ctx.registry, scope, slug, kind);
  if (refused !== null) return refused;

  const readDb = readDbFor(ctx, scope);
  const storedSource = await findCopySource(ctx, {
    scope,
    tenantId,
    slug,
    kind,
    locale: fromLocale,
  });
  const source = storedSource && toWorkingRow(storedSource, tenantId);
  const contentFormat = source?.contentFormat;
  if (!source || !isOneOf(CONTENT_FORMATS, contentFormat)) {
    return writeFailure(new NotFoundError("template-resource", `${slug}/${fromLocale}`));
  }

  if (!overwrite) {
    const target = await fetchOne<TemplateResourceRow>(readDb, templateResourcesTable, {
      tenantId,
      slug,
      kind,
      locale: toLocale,
    });
    if (target) {
      return writeFailure(new ValidationError({ fields: [targetExistsIssue(toLocale)] }));
    }
  }
  return {
    isSuccess: true,
    data: {
      scope,
      tenantId,
      source,
      contentFormat,
      sourceResources: parseLinkedResourceEntries(source.linkedResources),
      sourceIsForeign: source.tenantId !== tenantId,
    },
  };
}

export function makeCopyLocaleWrite(policy: TemplateEditPolicy) {
  return defineWriteHandler({
    name: "copy-locale",
    schema: copyLocaleSchema,
    access: templateEditAccess(policy.tenantEditable),
    description:
      "Copies the text of one locale of a template into another locale as a draft override of the caller's tenant, taking the tenant's own row or else the system default as the source; use it as the starting point for a translation. It refuses an existing target unless overwrite is set. With scope system (SystemAdmin only) both source and target are system-default rows and the target lands as a system draft; any other caller gets a 403. A TenantAdmin may copy only templates the app lists in tenantEditable, otherwise SystemAdmin only.",
    beforeTransaction: async (event, ctx) => {
      const request = await checkCopyRequest(ctx, policy, event);
      if (!request.isSuccess) return request;
      const { source, tenantId, sourceIsForeign, sourceResources } = request.data;
      const sourceStamp = { sourceId: source.id, sourceVersion: source.version };
      if (!sourceIsForeign) return { isSuccess: true, data: { ...sourceStamp, copies: [] } };
      const prepared = await prepareLinkedResourceCopiesBeforeTransaction({
        ctx,
        user: event.user,
        tenantId,
        resources: sourceResources,
      });
      if (!prepared.isSuccess) return prepared;
      return { ...prepared, data: { ...sourceStamp, copies: prepared.data } };
    },
    handler: async (event, ctx) => {
      const { slug, kind, toLocale } = event.payload;
      const request = await checkCopyRequest(ctx, policy, event);
      if (!request.isSuccess) return request;
      const { scope, tenantId, source, contentFormat, sourceResources, sourceIsForeign } =
        request.data;
      // The uploads were prepared for the source as it was before the transaction; a source that
      // changed since (own row created or deleted, edited) no longer matches them.
      if (
        event.prepared.sourceId !== source.id ||
        event.prepared.sourceVersion !== source.version
      ) {
        return writeFailure(
          new VersionConflictError({
            entityId: source.id,
            expectedVersion: event.prepared.sourceVersion,
            currentVersion: source.version,
          }),
        );
      }

      const variableSchema = storedRecord(source.variableSchema);
      const written = await writeTemplateRow({
        ctx,
        user: event.user,
        tenantId,
        scope,
        status: "draft",
        variables: resolveTemplateVariables(ctx.registry, slug, variableSchema),
        payload: {
          slug,
          kind,
          locale: toLocale,
          content: source.content,
          contentFormat,
          variableSchema,
          meta: parseStoredJson(source.meta),
          title: source.title,
          folder: source.folder,
        },
      });
      if (!written.isSuccess) return written;
      const resources = sourceIsForeign
        ? await createLinkedResourceCopies(
            { ctx, user: event.user, tenantId },
            event.prepared.copies,
          )
        : { isSuccess: true as const, data: sourceResources };
      if (!resources.isSuccess) return resources;
      const attached = await attachTemplateResources(ctx, {
        user: event.user,
        tenantId,
        templateId: written.data.id,
        resources: resources.data,
      });
      if (!attached.isSuccess) return attached;
      return written;
    },
  });
}
