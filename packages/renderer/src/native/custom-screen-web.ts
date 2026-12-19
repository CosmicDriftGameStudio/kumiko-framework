import { type ComponentType, createContext } from "react";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { formatPath } from "../app/nav.tsx";

/** Short ids of the hand-built screens that show the "open on the web" page here. */
export const WebOnlyScreensContext = createContext<ReadonlySet<string>>(new Set());

export function webOnlyScreenIdsOf(
  features: readonly FeatureSchema[],
  provided: Readonly<Record<string, ComponentType>> | undefined,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const feature of features) {
    for (const screen of feature.screens) {
      if (screen.type === "custom" && provided?.[screen.id] === undefined) ids.add(screen.id);
    }
  }
  return ids;
}

/** The web app's address of a screen: base (it may carry the app's path prefix), the workspace when there is one, the short id. */
export function webAddressOf(options: {
  readonly webBaseUrl: string;
  readonly workspaceId: string | undefined;
  readonly screenId: string;
}): string {
  const { webBaseUrl, workspaceId, screenId } = options;
  const path = formatPath({ screenId, ...(workspaceId !== undefined && { workspaceId }) });
  return `${webBaseUrl.replace(/(?<!\/)\/+$/, "")}${path}`;
}
