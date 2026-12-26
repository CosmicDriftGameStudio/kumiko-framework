import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import * as z from "zod";
import { templateResourceEntity, templateResourcesTable } from "../table.ts";
import { deliveryPolicyOf, type TemplateDeliveryPolicy } from "../template-delivery-policy.ts";
import {
  activeSinceOf,
  activeVersionOf,
  draftViewerTenantId,
  isSystemAdmin,
  parseTemplateDraft,
  servedVersionOf,
} from "../template-draft.ts";
import { type TemplateEditPolicy, templateEditAccess } from "../template-edit-policy.ts";
import {
  effectiveMailLayoutSlugs,
  effectiveRowsOf,
  isRowVisibleToCaller,
  ownLayoutSlugOf,
  preferredRow,
  TEMPLATE_LISTING_FIELDS,
  type TemplateListingRow,
} from "../template-listing.ts";
import { collectTemplateUsage, type EffectiveMailLayoutSlugs } from "../template-usage.ts";
import { readVariantOf, VARIANT_KIND } from "../template-variants.ts";
import { DEFAULT_MAIL_LAYOUT_SLUG, type TemplateStatus } from "../web/constants.ts";
import { TemplateResolverQueries } from "../web/qualified-names.ts";
import { templateTitleFallback, templateTitleKey } from "../web/template-title-key.ts";
import { storedRecord } from "./template-gates.ts";
import { tenantOverrideCountsResultSchema } from "./tenant-override-counts.query.ts";
import { defaultPdfLayoutSlug } from "./tenant-settings.ts";

const OVERVIEW_KINDS = ["mail", "document-pdf", "mail-layout", "pdf-layout"] as const;
type OverviewKind = (typeof OVERVIEW_KINDS)[number];

const OVERVIEW_ROW_LIMIT = 5000;
const LOCKED_OVERRIDE_I18N_KEY = "templateResolver.overview.lockedOverride";

export type OverviewOrigin = "tenant" | "system";
export type OverviewKindGroup = "mail" | "pdf" | "layout";

export type OverviewUsage = {
  readonly qualifiedName: string;
  readonly feature: string;
  readonly notification: string;
  readonly trigger: string | null;
};

export type OverviewRow = {
  readonly id: string;
  readonly slug: string;
  readonly kind: OverviewKind;
  readonly kindGroup: OverviewKindGroup;
  readonly title: string;
  /** The one value a list without the title cell translates: the title's i18n key, else the slug. */
  readonly titleKey: string;
  /** What a list shows when `titleKey` has no translation. */
  readonly titleFallback: string;
  readonly origin: OverviewOrigin;
  readonly locales: readonly string[];
  readonly status: TemplateStatus;
  readonly version: number;
  readonly draftVersion: number | null;
  readonly activeSince: string | null;
  readonly systemVersion: number | null;
  readonly layoutSlug: string | null;
  /** SystemAdmin only: a tenant override is stored but not delivered because the template is not unlocked for tenants. */
  readonly lockedOverride: boolean;
  readonly lockedOverrideI18nKey: string | null;
  /** Tenant row a reset acts on (resetToSystem takes a row id, the overview row is a slug group); set only while a system version exists to fall back to. */
  readonly lockedOverrideId: string | null;
  /** False when a locked override has no system version to fall back to, so a reset would be refused. */
  readonly canResetLockedOverride: boolean;
  readonly modifiedAt: string;
  readonly usedBy: readonly OverviewUsage[];
  readonly usedByCount: number;
  /** Locale of the row the overview shows (German first); a row action that acts on one locale starts from it. */
  readonly locale: string;
  /** Base slug when this row is a variant of a PDF template. */
  readonly variantOf: string | null;
  /** The app allows variants of this PDF template, so "create variant" applies to the row. */
  readonly variantsEnabled: boolean;
  /** SystemAdmin only, system-origin rows: tenants overriding this template; total is null without the tenant feature. */
  readonly overriddenBy?: { readonly active: number; readonly total: number | null };
};

export type OverviewResponse = {
  readonly rows: readonly OverviewRow[];
  readonly nextCursor: null;
  readonly total: number;
  /** True when the tenant has more template rows than the overview reads; rows and total are then incomplete. */
  readonly truncated: boolean;
};

function titleFieldsOf(
  row: TemplateListingRow,
): Pick<OverviewRow, "title" | "titleKey" | "titleFallback"> {
  const title = row.title ?? row.slug;
  const titled = { title, slug: row.slug, kind: row.kind };
  return {
    title,
    titleKey: templateTitleKey(titled),
    titleFallback: templateTitleFallback(titled),
  };
}

const SORT_FIELDS = ["title", "slug", "kind", "origin", "status", "modifiedAt"] as const;
type SortField = (typeof SORT_FIELDS)[number];

const KIND_GROUP: Readonly<Record<OverviewKind, OverviewKindGroup>> = {
  mail: "mail",
  "document-pdf": "pdf",
  "mail-layout": "layout",
  "pdf-layout": "layout",
};

function isOverviewKind(kind: string): kind is OverviewKind {
  return OVERVIEW_KINDS.some((candidate) => candidate === kind);
}

function isTemplateStatus(status: string): status is TemplateStatus {
  return status === "draft" || status === "active" || status === "archived";
}

function modifiedAtOf(row: TemplateListingRow): string {
  return (row.modifiedAt ?? row.insertedAt).toString();
}

function splitDocumentSlug(slug: string): { feature: string; notification: string } {
  const separator = slug.indexOf(":");
  return separator === -1
    ? { feature: "", notification: slug }
    : { feature: slug.slice(0, separator), notification: slug.slice(separator + 1) };
}

type ShownTitle = (row: OverviewRow) => string;
type Viewer = Parameters<typeof draftViewerTenantId>[0];
type OverviewDraft = Omit<OverviewRow, "usedBy" | "usedByCount">;

function isSortField(value: string): value is SortField {
  return SORT_FIELDS.some((candidate) => candidate === value);
}

// Another tenant's draft, including a system draft seen by a tenant, is never announced.
function draftVersionFor(user: Viewer, row: TemplateListingRow): number | null {
  const isOwnRow = row.tenantId === draftViewerTenantId(user, row);
  return isOwnRow && parseTemplateDraft(row.draft) !== null ? row.version : null;
}

// Version columns of one overview row: the served version, a waiting draft and the system version it overrides.
function versionFieldsOf(
  user: Viewer,
  preferred: TemplateListingRow,
  groupRows: readonly TemplateListingRow[],
): Pick<OverviewDraft, "version" | "draftVersion" | "activeSince" | "systemVersion"> {
  const isActive = preferred.status === "active";
  const systemSameLocale = groupRows.find(
    (row) => row.scope === "system" && row.locale === preferred.locale,
  );
  return {
    version: servedVersionOf(preferred),
    draftVersion: draftVersionFor(user, preferred),
    activeSince: isActive ? activeSinceOf(preferred).toString() : null,
    systemVersion: systemSameLocale === undefined ? null : activeVersionOf(systemSameLocale),
  };
}

function variantFieldsOf(
  preferred: TemplateListingRow,
  variantBaseSlugs: ReadonlySet<string>,
): Pick<OverviewRow, "locale" | "variantOf" | "variantsEnabled"> {
  const isPdf = preferred.kind === VARIANT_KIND;
  return {
    locale: preferred.locale,
    variantOf: isPdf ? readVariantOf(storedRecord(preferred.meta)) : null,
    variantsEnabled: isPdf && variantBaseSlugs.has(preferred.slug),
  };
}

// The layout a mail or PDF renders in; layouts themselves have none.
function shownLayoutSlugOf(row: TemplateListingRow, defaultPdfSlug: string): string | null {
  if (row.kind === "mail") return ownLayoutSlugOf(row) ?? DEFAULT_MAIL_LAYOUT_SLUG;
  if (row.kind === "document-pdf") return ownLayoutSlugOf(row) ?? defaultPdfSlug;
  return null;
}

function buildDrafts(
  visibleRows: readonly TemplateListingRow[],
  context: {
    readonly user: Viewer;
    readonly policy: TemplateDeliveryPolicy;
    readonly defaultPdfLayoutSlug: string;
    readonly variantBaseSlugs: ReadonlySet<string>;
  },
): OverviewDraft[] {
  const groups = Map.groupBy(
    visibleRows.filter((row) => isOverviewKind(row.kind)),
    (row) => `${row.kind}|${row.slug}`,
  );
  return [...groups].flatMap(([id, groupRows]): OverviewDraft[] => {
    const effective = effectiveRowsOf(groupRows, context.policy);
    const preferred = effective === null ? undefined : preferredRow(effective.rows);
    if (effective === null || preferred === undefined) return [];
    if (!isOverviewKind(preferred.kind) || !isTemplateStatus(preferred.status)) return [];
    return [
      {
        id,
        slug: preferred.slug,
        kind: preferred.kind,
        kindGroup: KIND_GROUP[preferred.kind],
        ...titleFieldsOf(preferred),
        origin: effective.origin,
        locales: [...new Set(effective.rows.map((row) => row.locale))].sort(compareByCodepoint),
        status: preferred.status,
        ...versionFieldsOf(context.user, preferred, groupRows),
        layoutSlug: shownLayoutSlugOf(preferred, context.defaultPdfLayoutSlug),
        lockedOverride: effective.lockedOverride,
        lockedOverrideI18nKey: effective.lockedOverride ? LOCKED_OVERRIDE_I18N_KEY : null,
        lockedOverrideId: effective.lockedOverrideId,
        canResetLockedOverride: effective.lockedOverrideId !== null,
        modifiedAt: modifiedAtOf(preferred),
        ...variantFieldsOf(preferred, context.variantBaseSlugs),
      },
    ];
  });
}

function usedByOf(
  draft: OverviewDraft,
  layoutSlugByDocument: ReadonlyMap<string, string>,
  registry: Parameters<typeof collectTemplateUsage>[0],
  effectiveLayouts: EffectiveMailLayoutSlugs,
): OverviewUsage[] {
  if (draft.kind === "mail" || draft.kind === "mail-layout") {
    return collectTemplateUsage(registry, draft.slug, draft.kind, effectiveLayouts).map(
      // guard:dup-ok usage field selection; only the object-literal shape matches other mappers
      (entry) => ({
        qualifiedName: entry.qualifiedName,
        feature: entry.feature,
        notification: entry.notification,
        trigger: entry.trigger,
      }),
    );
  }
  if (draft.kind !== "pdf-layout") return [];
  return [...layoutSlugByDocument]
    .filter(([, layoutSlug]) => layoutSlug === draft.slug)
    .map(([documentSlug]) => ({
      qualifiedName: documentSlug,
      ...splitDocumentSlug(documentSlug),
      trigger: null,
    }));
}

function withUsage(
  drafts: readonly OverviewDraft[],
  registry: Parameters<typeof collectTemplateUsage>[0],
  effectiveLayouts: EffectiveMailLayoutSlugs,
): OverviewRow[] {
  const layoutSlugByDocument = new Map(
    drafts.flatMap((draft) =>
      draft.kind === "document-pdf" && draft.layoutSlug !== null
        ? [[draft.slug, draft.layoutSlug] as const]
        : [],
    ),
  );
  return drafts.map((draft) => {
    const usedBy = usedByOf(draft, layoutSlugByDocument, registry, effectiveLayouts);
    return { ...draft, usedBy, usedByCount: usedBy.length };
  });
}

async function withOverriddenBy(
  rows: readonly OverviewRow[],
  ctx: HandlerContext,
): Promise<OverviewRow[]> {
  const overrides = tenantOverrideCountsResultSchema.parse(
    await ctx.dispatch.query(TemplateResolverQueries.tenantOverrideCounts, {}),
  );
  const activeByKey = new Map(
    overrides.counts.map((entry) => [`${entry.kind}|${entry.slug}`, entry.activeOverrides]),
  );
  return rows.map((row) =>
    row.origin === "system"
      ? {
          ...row,
          overriddenBy: {
            active: activeByKey.get(`${row.kind}|${row.slug}`) ?? 0,
            total: overrides.totalTenants,
          },
        }
      : row,
  );
}

function filterRows(
  rows: readonly OverviewRow[],
  { search, filters = [], layoutSlug }: OverviewPayload,
  shownTitle: ShownTitle,
): OverviewRow[] {
  const needle = search?.trim().toLowerCase() ?? "";
  const matchesSearch = (row: OverviewRow) =>
    needle === "" || `${shownTitle(row)} ${row.title} ${row.slug}`.toLowerCase().includes(needle);
  return rows.filter(
    (row) =>
      (layoutSlug === undefined || row.layoutSlug === layoutSlug) &&
      matchesSearch(row) &&
      filters.every((filter) => filter.value.includes(String(row[filter.field]))),
  );
}

function sortRows(
  rows: readonly OverviewRow[],
  { sort, sortDirection }: OverviewPayload,
  shownTitle: ShownTitle,
): OverviewRow[] {
  const field: SortField = sort !== undefined && isSortField(sort) ? sort : "modifiedAt";
  const direction = (sortDirection ?? "desc") === "desc" ? -1 : 1;
  const sortValue = (row: OverviewRow) =>
    field === "title" ? shownTitle(row) : String(row[field]);
  return [...rows].sort(
    (a, b) => direction * sortValue(a).localeCompare(sortValue(b)) || a.id.localeCompare(b.id),
  );
}

const overviewPayloadSchema = z.object({
  search: z.string().optional(),
  filters: z
    .array(
      z.object({
        field: z.enum(["kindGroup", "kind", "origin", "status", "slug"]),
        op: z.literal("in"),
        value: z.array(z.string()),
      }),
    )
    .optional(),
  layoutSlug: z.string().optional(),
  sort: z.string().optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).optional(),
  totalCount: z.boolean().optional(),
});
type OverviewPayload = z.infer<typeof overviewPayloadSchema>;

// A variant follows its base in the list, so the designer reads them as one group; a variant whose
// base the filter dropped keeps its sorted place. Slugs repeat across kinds (a mail and a PDF may
// share one), so only PDF rows count as a base.
function variantsUnderTheirBase(rows: readonly OverviewRow[]): OverviewRow[] {
  const isPdfBase = (row: OverviewRow) => row.kind === VARIANT_KIND && row.variantOf === null;
  const baseSlugs = new Set(rows.filter(isPdfBase).map((row) => row.slug));
  const isGrouped = (row: OverviewRow) => row.variantOf !== null && baseSlugs.has(row.variantOf);
  const variantsByBase = Map.groupBy(rows.filter(isGrouped), (row) => row.variantOf);
  return rows
    .filter((row) => !isGrouped(row))
    .flatMap((row) => (isPdfBase(row) ? [row, ...(variantsByBase.get(row.slug) ?? [])] : [row]));
}

async function loadListingRows(
  ctx: HandlerContext,
): Promise<{ readonly rows: readonly TemplateListingRow[]; readonly truncated: boolean }> {
  const fetchedRows = await selectMany<TemplateListingRow>(
    ctx.db,
    templateResourcesTable,
    { kind: { in: [...OVERVIEW_KINDS] } },
    {
      fields: TEMPLATE_LISTING_FIELDS,
      orderBy: { col: "id", direction: "asc" },
      limit: OVERVIEW_ROW_LIMIT + 1,
    },
  );
  const truncated = fetchedRows.length > OVERVIEW_ROW_LIMIT;
  if (truncated) {
    ctx.obs.log?.warn("template overview: row limit reached, result is incomplete", {
      limit: OVERVIEW_ROW_LIMIT,
    });
  }
  return { rows: truncated ? fetchedRows.slice(0, OVERVIEW_ROW_LIMIT) : fetchedRows, truncated };
}

export function makeOverviewQuery(policy: TemplateEditPolicy) {
  return defineQueryHandler({
    name: "overview",
    schema: overviewPayloadSchema,
    access: templateEditAccess(policy.tenantEditable),
    liveEntities: [templateResourceEntity.name],
    description:
      "Lists mail, PDF and layout templates as one row per slug and kind for the caller's tenant (optionally only the mails and PDFs using one layout slug): where the effective version comes from (own override or system), its locales, status and version (the served one; `draftVersion` is set when an unpublished draft waits beside it, `activeSince` says since when the served version applies), the system version it overrides, the layout it uses and which notifications or templates use it; templates of notifications registered with `systemOnly` are listed for SystemAdmins only, and a TenantAdmin sees only the templates the app lists in tenantEditable; a tenant override of a template that is not listed is not delivered, so the row shows the system version with `lockedOverride` true (SystemAdmin only); use it to browse and filter all templates at a glance.",
    handler: async (query, ctx) => {
      const { rows, truncated } = await loadListingRows(ctx);
      const visibleRows = rows.filter((row) =>
        isRowVisibleToCaller(policy, query.user, ctx.registry, row),
      );
      const deliveryPolicy = deliveryPolicyOf(ctx.registry);
      const variantBases = policy.tenantEditable.filter(
        (entry) => entry.kind === VARIANT_KIND && entry.variants === true,
      );
      const drafts = buildDrafts(visibleRows, {
        user: query.user,
        policy: deliveryPolicy,
        defaultPdfLayoutSlug: await defaultPdfLayoutSlug(ctx, query.user.tenantId),
        variantBaseSlugs: new Set(variantBases.map((entry) => entry.slug)),
      });
      const rowsWithUsage = withUsage(
        drafts,
        ctx.registry,
        effectiveMailLayoutSlugs(visibleRows, deliveryPolicy),
      );
      const overviewRows = isSystemAdmin(query.user)
        ? await withOverriddenBy(rowsWithUsage, ctx)
        : rowsWithUsage;
      // A seeded title can be an i18n key; search and sort must see what the admin sees.
      const i18n = createI18n(ctx.registry, { defaultLocale: "en" });
      const shownTitle: ShownTitle = (row) => {
        const named = i18n.t(row.titleKey, ctx.locale);
        return named === row.titleKey ? i18n.t(row.title, ctx.locale) : named;
      };
      const filtered = filterRows(overviewRows, query.payload, shownTitle);
      const ordered = variantsUnderTheirBase(sortRows(filtered, query.payload, shownTitle));
      const offset = query.payload.offset ?? 0;
      return {
        rows: ordered.slice(offset, offset + query.payload.limit),
        nextCursor: null,
        total: filtered.length,
        truncated,
      } satisfies OverviewResponse;
    },
  });
}
