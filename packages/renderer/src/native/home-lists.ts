import type { ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import { entityListDeclaresSearch } from "@cosmicdrift/kumiko-types/screen";
import { type CreateTarget, createTargetsOf } from "../app/create-targets.ts";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { qualifyScreenId } from "../app/qualify-screen-id.ts";
import { findOwnerFeature } from "../app/screen-lookup.ts";
import { entityQueryCommand } from "../app/screen-shared.tsx";
import type { HomeEntry } from "./home-groups.ts";

/** A menu entry whose screen is a list: what the start page needs to count it, search it and create into it. */
export type HomeListTarget = {
  readonly entry: HomeEntry;
  /** Title of the menu group the entry sits in; the plus menu sections by it. */
  readonly section?: string | undefined;
  readonly query: string;
  /** The fixed screen filter; the list's own payload minus user state. */
  readonly basePayload: Readonly<Record<string, unknown>>;
  readonly searchable: boolean;
  readonly columns: readonly ListColumnSpec[];
  /** Entity whose record a row opens. */
  readonly entityName: string | undefined;
  /** What the list's own page offers as its plus: its create screen, then its promoted navigate toolbar actions. */
  readonly creates: readonly CreateTarget[];
};

function targetOfFeature(
  entry: HomeEntry,
  feature: FeatureSchema,
  features: readonly FeatureSchema[],
  userRoles: readonly string[] | undefined,
): HomeListTarget | undefined {
  const screen = feature.screens.find(
    (candidate) => qualifyScreenId(feature.featureName, candidate.id) === entry.screen,
  );
  if (screen?.type === "entityList") {
    const entity = feature.entities[screen.entity];
    return {
      entry,
      query: entityQueryCommand(feature.featureName, screen.entity, "list"),
      basePayload: screen.filter === undefined ? {} : { filter: screen.filter },
      searchable:
        entity !== undefined &&
        feature.searchAdapterMissing !== true &&
        entityListDeclaresSearch(screen, entity),
      columns: screen.columns,
      entityName: screen.entity,
      creates: createTargetsOf(screen, feature, features, userRoles),
    };
  }
  if (screen?.type === "projectionList") {
    return {
      entry,
      query: screen.query,
      basePayload: screen.filter === undefined ? {} : { filter: screen.filter },
      searchable: screen.searchable === true,
      columns: screen.columns,
      entityName: screen.detailFor,
      creates: createTargetsOf(screen, feature, features, userRoles),
    };
  }
  return undefined;
}

/** The list a menu entry opens, or undefined when its screen is something else. */
export function homeListTargetOf(
  entry: HomeEntry,
  features: readonly FeatureSchema[],
  userRoles: readonly string[] | undefined,
): HomeListTarget | undefined {
  const owner = findOwnerFeature(features, entry.screen);
  return owner === undefined ? undefined : targetOfFeature(entry, owner, features, userRoles);
}

export function columnFieldOf(column: ListColumnSpec): string {
  return typeof column === "string" ? column : column.field;
}
