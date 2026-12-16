import type { NavNode } from "../headless/index.ts";

/**
 * Prunes the menu tree by qualified screen names (`feature:screen:id`) and drops the groups left empty.
 * `hidden` removes entries; `visible`, when set, is an allow list: only these entries stay, and `hidden` still removes on top.
 * Display only: the screens stay reachable by link and by their access rules; this is no permission.
 */
export function withoutHiddenScreens(
  nodes: readonly NavNode[],
  hidden: readonly string[] | undefined,
  visible?: readonly string[] | undefined,
): readonly NavNode[] {
  const hasHidden = hidden !== undefined && hidden.length > 0;
  if (!hasHidden && visible === undefined) return nodes;
  const hiddenSet = new Set(hidden);
  const visibleSet = visible === undefined ? undefined : new Set(visible);
  const isShown = (screen: string): boolean =>
    !hiddenSet.has(screen) && (visibleSet === undefined || visibleSet.has(screen));
  const prune = (list: readonly NavNode[]): NavNode[] =>
    list.flatMap((node) => {
      if (node.screen !== undefined && !isShown(node.screen)) return [];
      if (node.children.length === 0) return node.screen === undefined && visibleSet ? [] : [node];
      const children = prune(node.children);
      // A node with a screen of its own stays even when every child is hidden.
      return children.length === 0 && node.screen === undefined ? [] : [{ ...node, children }];
    });
  return prune(nodes);
}
