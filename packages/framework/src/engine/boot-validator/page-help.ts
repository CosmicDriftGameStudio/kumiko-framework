import type { PageHelpSpec, PageHelpStatusSection } from "@cosmicdrift/kumiko-types/screen";
import { hasLocaleValue, selectFacetOptionKey } from "../../i18n/required-surface-keys.ts";
import { parseRefTarget } from "../parse-ref-target.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { collectBootRuleViolations } from "./boot-report.ts";
import { bootRuleError } from "./boot-rule.ts";
import { relatedListSectionsOf } from "./card-meta-overflow.ts";
import { PAGE_HELP_RULES } from "./page-help-rules.ts";

type PageHelpSite = {
  /** Where the spec sits, for the message: `screen "id"` or `screen "id" relatedList "title"`. */
  readonly where: string;
  readonly kind: "screen" | "relatedList";
  /** Entity used when the spec names none: the entityList entity or the relatedList section entity. */
  readonly defaultEntity?: string;
  readonly section: PageHelpStatusSection;
};

function statusSitesOf(
  where: string,
  kind: PageHelpSite["kind"],
  pageHelp: PageHelpSpec | undefined,
  defaultEntity: string | undefined,
): readonly PageHelpSite[] {
  const entity = defaultEntity !== undefined && { defaultEntity };
  return (pageHelp?.sections ?? []).flatMap((section) =>
    section.kind === "status" ? [{ where, kind, section, ...entity }] : [],
  );
}

function pageHelpSitesOf(feature: FeatureDefinition): readonly PageHelpSite[] {
  return Object.values(feature.screens).flatMap((screen): readonly PageHelpSite[] => {
    const where = `screen "${screen.id}"`;
    if (screen.type === "entityList") {
      return statusSitesOf(where, "screen", screen.pageHelp, screen.entity);
    }
    if (screen.type !== "projectionDetail") return [];
    return [
      ...statusSitesOf(where, "screen", screen.pageHelp, undefined),
      ...relatedListSectionsOf(screen).flatMap((section) => {
        const sectionWhere = `${where} relatedList "${section.title}"`;
        return statusSitesOf(sectionWhere, "relatedList", section.pageHelp, section.entity);
      }),
    ];
  });
}

/** Places a relatedList carries a pageHelp that no screen renders: only a projectionDetail shows it. */
function unsupportedSitesOf(feature: FeatureDefinition): readonly string[] {
  return Object.values(feature.screens)
    .filter((screen) => screen.type === "entityEdit")
    .flatMap((screen) =>
      relatedListSectionsOf(screen)
        .filter((section) => section.pageHelp !== undefined)
        .map((section) => `screen "${screen.id}" relatedList "${section.title}"`),
    );
}

function translationByLocale(owner: FeatureDefinition, fullKey: string) {
  const local = fullKey.slice(owner.name.length + 1);
  return owner.translations?.[local] ?? owner.translations?.[fullKey];
}

function statusFieldOf(
  features: readonly FeatureDefinition[],
  feature: FeatureDefinition,
  site: PageHelpSite,
  prefix: string,
) {
  const statusField = site.section.field;
  const rawEntity = site.section.entity ?? site.defaultEntity;
  if (rawEntity === undefined) {
    throw bootRuleError(PAGE_HELP_RULES.statusFieldInvalid, {
      message:
        site.kind === "relatedList"
          ? `${prefix}: pageHelp.entity is required when the relatedList section names no entity.`
          : `${prefix}: pageHelp.entity is required on a projectionDetail.`,
    });
  }
  const { featureName, entityName } = parseRefTarget(rawEntity, feature.name);
  const owner = features.find((candidate) => candidate.name === featureName);
  if (owner === undefined) {
    throw bootRuleError(PAGE_HELP_RULES.statusFieldInvalid, {
      message: `${prefix}: pageHelp.entity "${rawEntity}" names unknown feature "${featureName}".`,
    });
  }
  const entity = owner.entities?.[entityName];
  if (entity === undefined) {
    throw bootRuleError(PAGE_HELP_RULES.statusFieldInvalid, {
      message: `${prefix}: pageHelp.entity "${rawEntity}" is not an entity of feature "${owner.name}".`,
    });
  }
  const field = entity.fields[statusField];
  if (field === undefined || field.type !== "select") {
    throw bootRuleError(PAGE_HELP_RULES.statusFieldInvalid, {
      message: `${prefix}: pageHelp status field "${statusField}" is not a select field of entity "${entityName}".`,
    });
  }
  return { owner, entityName, statusField, options: field.options };
}

function checkPageHelpSite(
  features: readonly FeatureDefinition[],
  feature: FeatureDefinition,
  site: PageHelpSite,
): void {
  const prefix = `[pageHelp] Feature "${feature.name}" ${site.where}`;
  const { owner, entityName, statusField, options } = statusFieldOf(
    features,
    feature,
    site,
    prefix,
  );
  const missing = options.flatMap((value) => {
    const labelKey = selectFacetOptionKey(owner.name, entityName, statusField, value);
    const helpKey = `${labelKey}:help`;
    const labelLocales = Object.keys(translationByLocale(owner, labelKey) ?? {});
    const help = translationByLocale(owner, helpKey);
    if (help === undefined && labelLocales.length === 0) return [`${value} -> ${helpKey}`];
    const gaps = labelLocales.filter((locale) => !hasLocaleValue(help?.[locale]));
    return gaps.length > 0 ? [`${value} -> ${helpKey} (${gaps.join(", ")})`] : [];
  });
  if (missing.length > 0) {
    throw bootRuleError(PAGE_HELP_RULES.optionHelpMissing, {
      message: `${prefix}: pageHelp field "${statusField}" lacks help text for option(s): ${missing.join("; ")}. Add them via r.translations(...) in feature "${owner.name}".`,
    });
  }
}

export function validatePageHelp(features: readonly FeatureDefinition[]): void {
  const checks = features.flatMap((feature) => [
    ...unsupportedSitesOf(feature).map((where) => () => {
      throw bootRuleError(PAGE_HELP_RULES.unsupportedSite, {
        message: `[pageHelp] Feature "${feature.name}" ${where}: pageHelp on a relatedList of an entityEdit is never shown.`,
      });
    }),
    ...pageHelpSitesOf(feature).map((site) => () => checkPageHelpSite(features, feature, site)),
  ]);
  collectBootRuleViolations(checks, (check) => check());
}
