import type { NavNode } from "../headless/index.ts";

/**
 * Drops the menu entries of the given screens (qualified names, `feature:screen:id`) and the groups left empty.
 * Display only: the screens stay reachable by link and by their access rules; this is no permission.
 */
export function withoutHiddenScreens(
  nodes: readonly NavNode[],
  hidden: readonly string[] | undefined,
): readonly NavNode[] {
  if (hidden === undefined || hidden.length === 0) return nodes;
  const hiddenSet = new Set(hidden);
  const prune = (list: readonly NavNode[]): NavNode[] =>
    list.flatMap((node) => {
      if (node.screen !== undefined && hiddenSet.has(node.screen)) return [];
      if (node.children.length === 0) return [node];
      const children = prune(node.children);
      return children.length === 0 ? [] : [{ ...node, children }];
    });
  return prune(nodes);
}
