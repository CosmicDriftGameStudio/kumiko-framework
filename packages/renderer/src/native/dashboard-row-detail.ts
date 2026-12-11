import type { DashboardListPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { hasDetailScreen } from "../app/nav.tsx";
import { lastSegment } from "../app/qn.ts";
import { isRecord } from "../headless/is-record.ts";

type RowLink = NonNullable<DashboardListPanel["rowLink"]>;

function entityIdOf(params: unknown): string | undefined {
  if (typeof params === "string" || typeof params === "number") {
    return params === "" ? undefined : String(params);
  }
  if (!isRecord(params)) return undefined;
  const { entityId } = params;
  return typeof entityId === "string" && entityId !== "" ? entityId : undefined;
}

/**
 * A row that links to an entity's edit screen opens the read-only detail page instead when the entity has one,
 * the way a tap in the list does. Undefined: the link goes where it says.
 */
export function rowDetailTargetOf(
  rowLink: RowLink,
  row: Readonly<Record<string, unknown>>,
  features: readonly FeatureSchema[],
): { readonly entity: string; readonly id: string } | undefined {
  const screenName = rowLink.screenField === undefined ? rowLink.screen : row[rowLink.screenField];
  const paramsField = rowLink.screenField === undefined ? rowLink.paramField : rowLink.paramsField;
  if (typeof screenName !== "string" || paramsField === undefined) return undefined;
  const screenId = lastSegment(screenName);
  for (const feature of features) {
    const screen = feature.screens.find((candidate) => candidate.id === screenId);
    if (screen === undefined) continue;
    if (screen.type !== "entityEdit" || !hasDetailScreen(features, screen.entity)) return undefined;
    const id = entityIdOf(row[paramsField]);
    return id === undefined ? undefined : { entity: screen.entity, id };
  }
  return undefined;
}
