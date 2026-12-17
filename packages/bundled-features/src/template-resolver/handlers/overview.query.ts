import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import * as z from "zod";
import {
  type TemplateResourceRow,
  templateResourceEntity,
  templateResourcesTable,
} from "../table.ts";
import {
  deliveryPolicyOf,
  isTenantOverrideServed,
  type TemplateDeliveryPolicy,
} from "../template-delivery-policy.ts";
import {
  activeSinceOf,
  activeVersionOf,
  draftViewerTenantId,
  isHiddenSystemDraft,
  isSystemAdmin,
  parseTemplateDraft,
  servedVersionOf,
} from "../template-draft.ts";
import {
  mayEditTemplate,
  type TemplateEditPolicy,
  templateEditAccess,
} from "../template-edit-policy.ts";
import { isSystemOnlyTemplateHiddenFrom } from "../template-system-only.ts";
import { collectTemplateUsage, type EffectiveMailLayoutSlugs } from "../template-usage.ts";
import { readVariantOf, VARIANT_KIND } from "../template-variants.ts";
import {
  DEFAULT_MAIL_LAYOUT_SLUG,
  FALLBACK_LOCALE,
  type TemplateStatus,
} from "../web/constants.ts";
import { TemplateResolverQueries } from "../web/qualified-names.ts";
import { templateTitleFallback, templateTitleKey } from "../web/template-title-key.ts";
import { storedRecord } from "./template-gates.ts";
import { tenantOverrideCountsResultSchema } from "./tenant-override-counts.query.ts";
import { defaultPdfLayoutSlug } from "./tenant-settings.ts";

// What overview and usage read; bodies (content, variableSchema, linkedResources) stay in the database.
export const TEMPLATE_LISTING_FIELDS = [
  "id",
  "version",
  "tenantId",
  "slug",
  "kind",
  "locale",
  "title",
  "meta",
  "scope",
  "status",
  "draft",
  "activeVersion",
  "activeSince",
  "insertedAt",
  "modifiedAt",
] as const satisfies readonly (keyof TemplateResourceRow)[];

export type TemplateListingRow = Pick<
  TemplateResourceRow,
  (typeof TEMPLATE_LISTING_FIELDS)[number]
>;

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

export function ownLayoutSlugOf(row: TemplateListingRow): string | null {
  const layoutSlug = storedRecord(row.meta)["layoutSlug"];
  return typeof layoutSlug === "string" ? layoutSlug : null;
}

function layoutSlugOf(row: TemplateListingRow, fallback = DEFAULT_MAIL_LAYOUT_SLUG): string {
  return ownLayoutSlugOf(row) ?? fallback;
}

function preferredRow(rows: readonly TemplateListingRow[]): TemplateListingRow | undefined {
  return (
    rows.find((row) => row.locale === FALLBACK_LOCALE) ??
    [...rows].sort((a, b) => a.locale.localeCompare(b.locale))[0]
  );
}

type EffectiveRows = {
  readonly origin: OverviewOrigin;
  readonly rows: TemplateListingRow[];
  readonly lockedOverride: boolean;
  readonly lockedOverrideId: string | null;
};

// A tenant row of a template that is not unlocked is not delivered, so the system version is the effective one.
export function effectiveRowsOf(
  rows: readonly TemplateListingRow[],
  policy: TemplateDeliveryPolicy,
): EffectiveRows | null {
  const tenantRows = rows.filter((row) => row.scope === "tenant");
  const systemRows = rows.filter((row) => row.scope === "system");
  const live = (list: TemplateListingRow[]) => list.filter((row) => row.status !== "archived");
  const liveTenant = live(tenantRows);
  const tenantServed = tenantRows.every((row) => isTenantOverrideServed(policy, row));
  if (!tenantServed && liveTenant.length > 0) {
    const liveSystem = live(systemRows);
    if (systemRows.length === 0)
      return { origin: "tenant", rows: liveTenant, lockedOverride: true, lockedOverrideId: null };
    const lockedRow = preferredRow(liveTenant);
    return {
      origin: "system",
      rows: liveSystem.length > 0 ? liveSystem : systemRows,
      lockedOverride: true,
      lockedOverrideId: lockedRow === undefined ? null : String(lockedRow.id),
    };
  }
  if (liveTenant.length > 0)
    return { origin: "tenant", rows: liveTenant, lockedOverride: false, lockedOverrideId: null };
  if (systemRows.length > 0) {
    const liveSystem = live(systemRows);
    return {
      origin: "system",
      rows: liveSystem.length > 0 ? liveSystem : systemRows,
      lockedOverride: false,
      lockedOverrideId: null,
    };
  }
  return tenantRows.length > 0
    ? { origin: "tenant", rows: tenantRows, lockedOverride: false, lockedOverrideId: null }
    : null;
}

export function isRowVisibleToCaller(
  policy: TemplateEditPolicy,
  user: Parameters<typeof isHiddenSystemDraft>[0],
  registry: Parameters<typeof isSystemOnlyTemplateHiddenFrom>[1],
  row: TemplateListingRow,
): boolean {
  return (
    !isHiddenSystemDraft(user, row) &&
    !isSystemOnlyTemplateHiddenFrom(user, registry, row) &&
    mayEditTemplate(policy, user, row)
  );
}

export function effectiveMailLayoutSlugs(
  rows: readonly TemplateListingRow[],
  policy: TemplateDeliveryPolicy,
): EffectiveMailLayoutSlugs {
  const byLocale = new Map<string, TemplateListingRow[]>();
  for (const row of rows) {
    if (row.kind !== "mail") continue;
    const key = `${row.slug}\u0000${row.locale}`;
    byLocale.set(key, [...(byLocale.get(key) ?? []), row]);
  }
  const bySlug = new Map<string, Map<string, string>>();
  for (const group of byLocale.values()) {
    const effectiveRows = effectiveRowsOf(group, policy);
    // A locked tenant row without a system row is not delivered, so it names no layout.
    if (effectiveRows?.lockedOverride && effectiveRows.origin === "tenant") continue;
    const effective = effectiveRows?.rows[0];
    // All-archived: the renderer falls back to the code-registered template.
    if (effective === undefined || effective.status === "archived") continue;
    const locales = bySlug.get(effective.slug) ?? new Map<string, string>();
    locales.set(effective.locale, layoutSlugOf(effective));
    bySlug.set(effective.slug, locales);
  }
  return bySlug;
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

function compareBy(
  field: SortField,
  a: OverviewRow,
  b: OverviewRow,
  shownTitle: ShownTitle,
): number {
  if (field === "title") return shownTitle(a).localeCompare(shownTitle(b));
  return String(a[field]).localeCompare(String(b[field]));
}

function isSortField(value: string): value is SortField {
  return SORT_FIELDS.some((candidate) => candidate === value);
}

type OverviewDraft = Omit<OverviewRow, "usedBy" | "usedByCount">;
const OVERVIEW_FILTER_FIELDS = ["kindGroup", "kind", "origin", "status", "slug"] as const;
type OverviewFilter = {
  readonly field: (typeof OVERVIEW_FILTER_FIELDS)[number];
  readonly value: readonly string[];
};

function groupBySlugAndKind(
  rows: readonly TemplateListingRow[],
): Map<string, TemplateListingRow[]> {
  const groups = new Map<string, TemplateListingRow[]>();
  for (const row of rows) {
    if (!isOverviewKind(row.kind)) continue;
    const key = `${row.kind}|${row.slug}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

// Another tenant's draft, including a system draft seen by a tenant, is never announced.
function draftVersionFor(
  user: { readonly tenantId: string; readonly roles: readonly string[] },
  row: TemplateListingRow,
): number | null {
  const isOwnRow = row.tenantId === draftViewerTenantId(user, row);
  return isOwnRow && parseTemplateDraft(row.draft) !== null ? row.version : null;
}

// Version columns of one overview row: the served version, a waiting draft and the system version it overrides.
function versionFieldsOf(
  user: { readonly tenantId: string; readonly roles: readonly string[] },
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

function buildDrafts(
  groups: ReadonlyMap<string, readonly TemplateListingRow[]>,
  user: { readonly tenantId: string; readonly roles: readonly string[] },
  policy: TemplateDeliveryPolicy,
  defaultPdfLayoutSlug: string,
  variantBaseSlugs: ReadonlySet<string>,
): {
  readonly drafts: OverviewDraft[];
  readonly layoutSlugByDocument: Map<string, string>;
} {
  const layoutSlugByDocument = new Map<string, string>();
  const drafts: OverviewDraft[] = [];
  for (const [id, groupRows] of groups) {
    const effective = effectiveRowsOf(groupRows, policy);
    const preferred = effective === null ? undefined : preferredRow(effective.rows);
    if (effective === null || preferred === undefined) continue;
    if (!isOverviewKind(preferred.kind) || !isTemplateStatus(preferred.status)) continue;
    const isDocument = preferred.kind === "mail" || preferred.kind === "document-pdf";
    const layoutSlug = isDocument
      ? layoutSlugOf(
          preferred,
          preferred.kind === "document-pdf" ? defaultPdfLayoutSlug : DEFAULT_MAIL_LAYOUT_SLUG,
        )
      : null;
    if (layoutSlug !== null && preferred.kind === "document-pdf") {
      layoutSlugByDocument.set(preferred.slug, layoutSlug);
    }
    drafts.push({
      id,
      slug: preferred.slug,
      kind: preferred.kind,
      kindGroup: KIND_GROUP[preferred.kind],
      ...titleFieldsOf(preferred),
      origin: effective.origin,
      locales: [...new Set(effective.rows.map((row) => row.locale))].sort(compareByCodepoint),
      status: preferred.status,
      ...versionFieldsOf(user, preferred, groupRows),
      layoutSlug,
      lockedOverride: effective.lockedOverride,
      lockedOverrideI18nKey: effective.lockedOverride ? LOCKED_OVERRIDE_I18N_KEY : null,
      lockedOverrideId: effective.lockedOverrideId,
      canResetLockedOverride: effective.lockedOverrideId !== null,
      modifiedAt: modifiedAtOf(preferred),
      ...variantFieldsOf(preferred, variantBaseSlugs),
    });
  }
  return { drafts, layoutSlugByDocument };
}

function withUsage(
  draft: OverviewDraft,
  layoutSlugByDocument: ReadonlyMap<string, string>,
  registry: Parameters<typeof collectTemplateUsage>[0],
  effectiveLayouts: EffectiveMailLayoutSlugs,
): OverviewRow {
  let usedBy: OverviewUsage[] = [];
  if (draft.kind === "mail" || draft.kind === "mail-layout") {
    usedBy = collectTemplateUsage(registry, draft.slug, draft.kind, effectiveLayouts).map(
      // guard:dup-ok usage field selection; only the object-literal shape matches other mappers
      (entry) => ({
        qualifiedName: entry.qualifiedName,
        feature: entry.feature,
        notification: entry.notification,
        trigger: entry.trigger,
      }),
    );
  } else if (draft.kind === "pdf-layout") {
    usedBy = [...layoutSlugByDocument]
      .filter(([, layoutSlug]) => layoutSlug === draft.slug)
      .map(([documentSlug]) => ({
        qualifiedName: documentSlug,
        ...splitDocumentSlug(documentSlug),
        trigger: null,
      }));
  }
  return { ...draft, usedBy, usedByCount: usedBy.length };
}

function withOverriddenBy(
  rows: readonly OverviewRow[],
  overrides: z.infer<typeof tenantOverrideCountsResultSchema>,
): OverviewRow[] {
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
  search: string | undefined,
  filters: readonly OverviewFilter[],
  layoutSlug: string | undefined,
  shownTitle: ShownTitle,
): OverviewRow[] {
  const needle = search?.trim().toLowerCase() ?? "";
  return rows.filter((row) => {
    if (layoutSlug !== undefined && row.layoutSlug !== layoutSlug) return false;
    if (
      needle !== "" &&
      !`${shownTitle(row)} ${row.title} ${row.slug}`.toLowerCase().includes(needle)
    ) {
      return false;
    }
    return filters.every((filter) => filter.value.includes(String(row[filter.field])));
  });
}

const filterSchema = z.object({
  field: z.enum(OVERVIEW_FILTER_FIELDS),
  op: z.literal("in"),
  value: z.array(z.string()),
});

// A variant follows its base in the list, so the designer reads them as one group; a variant whose
// base the filter dropped keeps its sorted place. Slugs repeat across kinds (a mail and a PDF may
// share one), so only PDF rows count as a base.
function variantsUnderTheirBase(rows: readonly OverviewRow[]): OverviewRow[] {
  const isPdfBase = (row: OverviewRow) => row.kind === VARIANT_KIND && row.variantOf === null;
  const baseSlugs = new Set(rows.filter(isPdfBase).map((row) => row.slug));
  const isGrouped = (row: OverviewRow) => row.variantOf !== null && baseSlugs.has(row.variantOf);
  const variantsByBase = new Map<string, OverviewRow[]>();
  for (const row of rows) {
    if (row.variantOf === null || !isGrouped(row)) continue;
    variantsByBase.set(row.variantOf, [...(variantsByBase.get(row.variantOf) ?? []), row]);
  }
  return rows
    .filter((row) => !isGrouped(row))
    .flatMap((row) => (isPdfBase(row) ? [row, ...(variantsByBase.get(row.slug) ?? [])] : [row]));
}

export function makeOverviewQuery(policy: TemplateEditPolicy) {
  return defineQueryHandler({
    name: "overview",
    schema: z.object({
      search: z.string().optional(),
      filters: z.array(filterSchema).optional(),
      layoutSlug: z.string().optional(),
      sort: z.string().optional(),
      sortDirection: z.enum(["asc", "desc"]).optional(),
      limit: z.number().int().min(1).max(200).default(50),
      offset: z.number().int().min(0).optional(),
      totalCount: z.boolean().optional(),
    }),
    access: templateEditAccess(policy.tenantEditable),
    liveEntities: [templateResourceEntity.name],
    description:
      "Lists mail, PDF and layout templates as one row per slug and kind for the caller's tenant (optionally only the mails and PDFs using one layout slug): where the effective version comes from (own override or system), its locales, status and version (the served one; `draftVersion` is set when an unpublished draft waits beside it, `activeSince` says since when the served version applies), the system version it overrides, the layout it uses and which notifications or templates use it; templates of notifications registered with `systemOnly` are listed for SystemAdmins only, and a TenantAdmin sees only the templates the app lists in tenantEditable; a tenant override of a template that is not listed is not delivered, so the row shows the system version with `lockedOverride` true (SystemAdmin only); use it to browse and filter all templates at a glance.",
    handler: async (query, ctx) => {
      const payload = query.payload;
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
      const rows = truncated ? fetchedRows.slice(0, OVERVIEW_ROW_LIMIT) : fetchedRows;
      if (truncated) {
        ctx.obs.log?.warn("template overview: row limit reached, result is incomplete", {
          limit: OVERVIEW_ROW_LIMIT,
        });
      }

      const visibleRows = rows.filter((row) =>
        isRowVisibleToCaller(policy, query.user, ctx.registry, row),
      );
      const deliveryPolicy = deliveryPolicyOf(ctx.registry);
      const { drafts, layoutSlugByDocument } = buildDrafts(
        groupBySlugAndKind(visibleRows),
        query.user,
        deliveryPolicy,
        await defaultPdfLayoutSlug(ctx, query.user.tenantId),
        new Set(
          policy.tenantEditable
            .filter((entry) => entry.kind === VARIANT_KIND && entry.variants === true)
            .map((entry) => entry.slug),
        ),
      );
      const effectiveLayouts = effectiveMailLayoutSlugs(visibleRows, deliveryPolicy);
      const rowsWithUsage = drafts.map((draft) =>
        withUsage(draft, layoutSlugByDocument, ctx.registry, effectiveLayouts),
      );
      const overviewRows = isSystemAdmin(query.user)
        ? withOverriddenBy(
            rowsWithUsage,
            tenantOverrideCountsResultSchema.parse(
              await ctx.dispatch.query(TemplateResolverQueries.tenantOverrideCounts, {}),
            ),
          )
        : rowsWithUsage;
      // A seeded title can be an i18n key; search and sort must see what the admin sees.
      const i18n = createI18n(ctx.registry, { defaultLocale: "en" });
      const shownTitle: ShownTitle = (row) => i18n.t(row.title, ctx.locale);
      const filtered = filterRows(
        overviewRows,
        payload.search,
        payload.filters ?? [],
        payload.layoutSlug,
        shownTitle,
      );

      const sortField: SortField =
        payload.sort !== undefined && isSortField(payload.sort) ? payload.sort : "modifiedAt";
      const direction = (payload.sortDirection ?? "desc") === "desc" ? -1 : 1;
      filtered.sort(
        (a, b) => direction * compareBy(sortField, a, b, shownTitle) || a.id.localeCompare(b.id),
      );

      const ordered = variantsUnderTheirBase(filtered);
      const offset = payload.offset ?? 0;
      return {
        rows: ordered.slice(offset, offset + payload.limit),
        nextCursor: null,
        total: filtered.length,
        truncated,
      } satisfies OverviewResponse;
    },
  });
}
