import type { NavNode } from "../headless/index.ts";
import { lastSegment } from "../index.ts";

/** Screen id to the icon key of the menu entry that leads there; an entry without an icon takes its group's. */
export function collectScreenIcons(
  nodes: readonly NavNode[],
  into: Map<string, string> = new Map(),
  inherited?: string,
): Map<string, string> {
  for (const node of nodes) {
    const icon = node.icon ?? inherited;
    if (node.screen !== undefined && icon !== undefined) into.set(lastSegment(node.screen), icon);
    collectScreenIcons(node.children, into, icon);
  }
  return into;
}
