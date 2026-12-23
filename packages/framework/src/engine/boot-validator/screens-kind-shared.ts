import { compareByCodepoint } from "../../utils/compare.ts";
import { bootRuleError } from "./boot-rule.ts";
import { entityColumnType, validateDateOnlyAfterDays } from "./date-only-after-days.ts";
import { FORM_LAYOUT_RULES } from "./screens-forms-layout-rules.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
// Checks shared by several screen kinds; each helper takes the kind it reports under.
// Dependencies point one way: screens-kind-*.ts -> here ->
// screens-dashboard/forms/lists -> screens-actions.

import type { ConfigKeyDefinition } from "@cosmicdrift/kumiko-types/config";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { qualifyEntityName } from "../qualified-name.ts";
import { isWriteFormEditSection, type normalizeListColumn } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";

import type {
  EditExtensionSection,
  EditFieldsSection,
  EditLayout,
  EditSectionSpec,
  RowAction,
} from "../types/screen.ts";
import { isRowClickAction, validateActionHasIcon } from "./screens-actions.ts";
import { listActionSite, validateRowActionTarget } from "./screens-list-actions.ts";
import { rejectInertColumnSortable, validateColumnRendererForm } from "./screens-lists.ts";
import {
  assertRefTargetRegistered,
  type NavigateTargetLookups,
  type ScreenSite,
} from "./screens-nav-targets.ts";
import {
  type resolveRowActionNavigateTarget,
  validateNavigateActionTab,
} from "./screens-navigate-target.ts";
import { validateRecordActionRedirect } from "./screens-redirect.ts";

export type ScreenValidationContext = NavigateTargetLookups & {
  readonly feature: FeatureDefinition;
  readonly featureMap: ReadonlyMap<string, FeatureDefinition>;
  readonly allWriteHandlerQns: ReadonlySet<string>;
  readonly configKeyDefsByQn: ReadonlyMap<string, ConfigKeyDefinition>;
};

export function findEntityFeature(
  entityName: string,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): string | undefined {
  for (const [name, feature] of featureMap) {
    if (feature.entities?.[entityName]) return name;
  }
  return undefined;
}

export function buildUnknownFieldMessage(
  site: ScreenSite,
  fieldName: string,
  entityName: string,
  knownFields: ReadonlySet<string>,
): string {
  const { featureName, screenId } = site;
  const known = [...knownFields].sort(compareByCodepoint).join(", ");
  return (
    `[Feature ${featureName}] Screen "${screenId}" references field "${fieldName}" ` +
    `which does not exist on entity "${entityName}" (known: ${known}).`
  );
}

// entityList / entityEdit: entity-refs are feature-local.
export function resolveScreenEntity(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  entityName: string,
): EntityDefinition {
  const { screenId } = site;
  const entityDef = ctx.feature.entities?.[entityName];
  if (entityDef) return entityDef;
  const known =
    Object.keys(ctx.feature.entities ?? {})
      .sort(compareByCodepoint)
      .join(", ") || "(none)";
  const crossFeature = findEntityFeature(entityName, ctx.featureMap);
  const hint = crossFeature
    ? ` Entity "${entityName}" is owned by feature "${crossFeature}" — cross-feature screen ownership is not supported.`
    : "";
  throw bootRuleError(SCREEN_KIND_RULES.entityNotDeclared, {
    message:
      `[Feature ${ctx.feature.name}] Screen "${screenId}" references entity "${entityName}" ` +
      `which is not declared in this feature (known: ${known}).${hint}`,
  });
}

export function rejectMissingQuery(
  site: ScreenSite<"projectionList" | "projectionDetail" | "timeline">,
  query: unknown,
): void {
  if (!query || typeof query !== "string") {
    throw bootRuleError(SCREEN_KIND_RULES.queryEmpty, {
      message: `${site.where} has empty or non-string query. Set query to a registered query name.`,
    });
  }
}

// An empty column list would render a blank table: almost always an
// in-progress screen the author forgot to fill in.
export function rejectEmptyColumns(
  site: ScreenSite<"projectionList" | "entityList">,
  columnCount: number,
): void {
  if (columnCount === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.columnsEmpty, {
      message: `${site.where} has an empty columns list — ` + `declare at least one column.`,
    });
  }
}

export function validateListColumnRendering(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionList" | "entityList">,
  column: ReturnType<typeof normalizeListColumn>,
  entity?: EntityDefinition,
): void {
  const featureName = ctx.feature.name;
  validateColumnRendererForm(site, column);
  validateDateOnlyAfterDays(
    site.where,
    column,
    entity === undefined ? undefined : entityColumnType(entity, column.field),
  );
  rejectInertColumnSortable(site, column);
  if (column.refEntity !== undefined) {
    assertRefTargetRegistered(
      site.where,
      `column "${column.field}" (refEntity)`,
      column.refEntity,
      featureName,
      ctx.featureMap,
    );
  }
}

export function rejectNonArrayInFilter(
  site: ScreenSite<"projectionList" | "entityList">,
  filter: { readonly op: string; readonly value?: unknown },
): void {
  if (filter.op === "in" && !Array.isArray(filter.value)) {
    throw bootRuleError(SCREEN_KIND_RULES.filterInNeedsArray, {
      message:
        `${site.where} filter.op "in" requires ` +
        `filter.value to be a readonly array. Pass an array as filter.value.`,
    });
  }
}

// A layout with zero sections renders as nothing: reject at boot so the
// author sees it before the blank form surprises them.
export function rejectEmptySections(
  site: ScreenSite<"projectionDetail" | "configEdit" | "entityEdit">,
  sectionCount: number,
): void {
  if (sectionCount === 0) {
    throw bootRuleError(FORM_LAYOUT_RULES.sectionsEmpty, {
      message: `${site.where} has an empty sections list — ` + `declare at least one section.`,
    });
  }
}

export function assertExtensionSectionHasComponent(
  site: ScreenSite<"projectionDetail" | "configEdit" | "entityEdit">,
  section: EditExtensionSection,
): void {
  if (section.component?.react === undefined && section.component?.native === undefined) {
    throw bootRuleError(FORM_LAYOUT_RULES.extensionSectionNoComponent, {
      message:
        `${site.where} extension section ` +
        `"${section.title}" has no component — declare a react/native component marker.`,
    });
  }
}

// relatedList and writeForm sections exist on projectionDetail only; what
// remains afterwards is a plain fields/groups section.
export function rejectProjectionDetailOnlySection(
  site: ScreenSite<"configEdit" | "entityEdit">,
  section: Exclude<EditSectionSpec, EditExtensionSection>,
): asserts section is EditFieldsSection {
  if (section.kind === "relatedList") {
    throw bootRuleError(FORM_LAYOUT_RULES.relatedListSectionUnsupported, {
      message:
        `${site.where} relatedList section ` +
        `"${section.title}" is not supported — relatedList is a projectionDetail-only ` +
        `primitive (fw#2166). Move the section to a projectionDetail screen or remove it.`,
    });
  }
  if (isWriteFormEditSection(section)) {
    throw bootRuleError(FORM_LAYOUT_RULES.writeFormSectionUnsupported, {
      message:
        `${site.where} writeForm section ` +
        `"${section.title}" is not supported — writeForm is a projectionDetail-only primitive. Move the section to a projectionDetail screen or remove it.`,
    });
  }
}

export function editSectionLabel(section: EditSectionSpec): string {
  return section.title ?? section.id ?? "(untitled)";
}

// Only projectionDetail reads layout.sectionStyle and the section width; elsewhere they boot and do nothing.
export function rejectProjectionDetailOnlyCardsOptions(
  site: ScreenSite<"entityEdit" | "configEdit" | "actionForm">,
  layout: EditLayout,
): void {
  if (layout.sectionStyle !== undefined) {
    throw bootRuleError(SCREEN_KIND_RULES.cardsOptionUnsupported, {
      message: `${site.where} sets layout.sectionStyle — it only applies to projectionDetail screens.`,
    });
  }
  for (const section of layout.sections) {
    if (section.width === undefined) continue;
    throw bootRuleError(SCREEN_KIND_RULES.cardsOptionUnsupported, {
      message: `${site.where} section "${editSectionLabel(
        section,
      )}" sets width — it only applies to projectionDetail screens.`,
    });
  }
}

export function validateRecordSectionActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail" | "entityEdit">,
  section: EditSectionSpec,
): void {
  const { screenId, screenKind: kind } = site;
  const actionContext = `section "${editSectionLabel(section)}" action`;
  // Footer buttons are text-only by default; a declared icon still has to be registered.
  const textOnly = isWriteFormEditSection(section) && section.placement === "footer";
  for (const action of section.actions ?? []) {
    if (!textOnly || action.icon !== undefined)
      validateActionHasIcon(ctx.feature.name, screenId, kind, actionContext, action);
    validateRecordActionRedirect(ctx, site, action);
    validateNavigateActionTab(ctx, site, actionContext, action);
  }
}

const NO_ROW_SUBJECT: Record<"projectionDetail" | "entityEdit", string> = {
  projectionDetail: "a detail screen",
  entityEdit: "an edit screen",
};

// Header actions reuse RowAction (the displayed record stands in for the row),
// so the same navigate/writeHandler existence checks as list rowActions apply.
// `rowClick` is rejected outright: there is no row to click.
export function validateRecordHeaderAction(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail" | "entityEdit">,
  screenEntity: string | undefined,
  action: RowAction,
): void {
  const { screenId, screenKind: kind } = site;
  const featureName = ctx.feature.name;
  validateRecordActionRedirect(ctx, site, action);
  if (isRowClickAction(action)) {
    throw bootRuleError(SCREEN_KIND_RULES.headerActionRowClick, {
      message:
        `[Feature ${featureName}] Screen "${qualifyEntityName(featureName, "screen", screenId)}" ` +
        `(${kind}) action "${action.id}" sets rowClick: true — there is no row to ` +
        `click on ${NO_ROW_SUBJECT[kind]}. Remove rowClick.`,
    });
  }
  validateRowActionTarget(
    ctx,
    listActionSite(site, screenEntity, `Screen "${screenId}" (${kind})`),
    action,
    { actionLabel: "action", paramsLabel: "rowAction" },
  );
}

type NavigateLink = {
  readonly screen?: string;
  readonly entity?: string;
  readonly entityId?: string;
  readonly tab?: string;
};

export function navigateActionFromLink(
  id: string,
  navigate: NavigateLink,
): Parameters<typeof resolveRowActionNavigateTarget>[3] {
  return {
    kind: "navigate",
    id,
    label: id,
    ...(navigate.screen !== undefined ? { screen: navigate.screen } : {}),
    ...(navigate.entity !== undefined ? { entity: navigate.entity } : {}),
    ...(navigate.entityId !== undefined ? { entityId: navigate.entityId } : {}),
    ...(navigate.tab !== undefined ? { tab: navigate.tab } : {}),
  };
}
