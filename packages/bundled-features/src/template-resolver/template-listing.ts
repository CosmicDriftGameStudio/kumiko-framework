import { storedRecord } from "./handlers/template-gates.ts";
import type { TemplateResourceRow } from "./table.ts";
import { isTenantOverrideServed, type TemplateDeliveryPolicy } from "./template-delivery-policy.ts";
import { isHiddenSystemDraft } from "./template-draft.ts";
import { mayEditTemplate, type TemplateEditPolicy } from "./template-edit-policy.ts";
import { isSystemOnlyTemplateHiddenFrom } from "./template-system-only.ts";
import type { EffectiveMailLayoutSlugs } from "./template-usage.ts";
import { DEFAULT_MAIL_LAYOUT_SLUG, FALLBACK_LOCALE } from "./web/constants.ts";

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

export function ownLayoutSlugOf(row: TemplateListingRow): string | null {
  const layoutSlug = storedRecord(row.meta)["layoutSlug"];
  return typeof layoutSlug === "string" ? layoutSlug : null;
}

export function preferredRow(rows: readonly TemplateListingRow[]): TemplateListingRow | undefined {
  return (
    rows.find((row) => row.locale === FALLBACK_LOCALE) ??
    [...rows].sort((a, b) => a.locale.localeCompare(b.locale))[0]
  );
}

type EffectiveRows = {
  readonly origin: "tenant" | "system";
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
  const isLive = (row: TemplateListingRow) => row.status !== "archived";
  const liveTenant = tenantRows.filter(isLive);
  const isLocked =
    liveTenant.length > 0 && !tenantRows.every((row) => isTenantOverrideServed(policy, row));
  // A locked override stays the shown row only while there is no system version to fall back to.
  if (liveTenant.length > 0 && (!isLocked || systemRows.length === 0)) {
    return { origin: "tenant", rows: liveTenant, lockedOverride: isLocked, lockedOverrideId: null };
  }
  if (systemRows.length > 0) {
    const liveSystem = systemRows.filter(isLive);
    const lockedRow = isLocked ? preferredRow(liveTenant) : undefined;
    return {
      origin: "system",
      rows: liveSystem.length > 0 ? liveSystem : systemRows,
      lockedOverride: isLocked,
      lockedOverrideId: lockedRow === undefined ? null : String(lockedRow.id),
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

// The row a mail of one slug and locale renders from; none when it renders the code-registered template.
function renderedRowOf(
  rows: readonly TemplateListingRow[],
  policy: TemplateDeliveryPolicy,
): TemplateListingRow | undefined {
  const effective = effectiveRowsOf(rows, policy);
  // A locked tenant row without a system row is not delivered, so it names no layout.
  if (effective?.lockedOverride && effective.origin === "tenant") return undefined;
  const row = effective?.rows[0];
  // All-archived: the renderer falls back to the code-registered template.
  return row?.status === "archived" ? undefined : row;
}

export function effectiveMailLayoutSlugs(
  rows: readonly TemplateListingRow[],
  policy: TemplateDeliveryPolicy,
): EffectiveMailLayoutSlugs {
  const mailRows = rows.filter((row) => row.kind === "mail");
  const bySlug = new Map<string, Map<string, string>>();
  for (const group of Map.groupBy(mailRows, (row) => `${row.slug}\u0000${row.locale}`).values()) {
    const row = renderedRowOf(group, policy);
    if (row === undefined) continue;
    bySlug
      .getOrInsertComputed(row.slug, () => new Map<string, string>())
      .set(row.locale, ownLayoutSlugOf(row) ?? DEFAULT_MAIL_LAYOUT_SLUG);
  }
  return bySlug;
}
