import type { DashboardListPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import { screenLinkFor } from "../components/use-render-list-columns.ts";
import type { CellLink } from "../headless/index.ts";
import type { ScreenLinkResolver } from "./reference-link.ts";

export function rowLinkResolverOf(
  rowLink: NonNullable<DashboardListPanel["rowLink"]>,
  resolveScreenLink: ScreenLinkResolver,
): (row: Readonly<Record<string, unknown>>) => CellLink | undefined {
  if (rowLink.screenField !== undefined) {
    const link = screenLinkFor(resolveScreenLink, rowLink.screenField, rowLink.paramsField);
    return (row) => link(undefined, row);
  }
  const { paramField, screen } = rowLink;
  return (row) => {
    const value = paramField === undefined ? undefined : row[paramField];
    // A string or number is the record id; an object is the row's own link params (entityId plus search params).
    if (typeof value === "object" && value !== null) return resolveScreenLink(screen, value);
    if (typeof value === "string" || typeof value === "number") {
      return resolveScreenLink(screen, value === "" ? undefined : { entityId: String(value) });
    }
    return resolveScreenLink(screen, undefined);
  };
}
