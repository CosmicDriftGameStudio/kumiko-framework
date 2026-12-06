import type { NavNode } from "../headless/index.ts";

export type HomeEntry = {
  readonly qualifiedName: string;
  readonly label: string;
  readonly screen: string;
  readonly icon: string | undefined;
};

export type HomeGroup = {
  /** Undefined for the entries that sit outside any group. */
  readonly title: string | undefined;
  readonly entries: readonly HomeEntry[];
};

function entriesOf(
  nodes: readonly NavNode[],
  translate: (label: string) => string,
  inheritedIcon: string | undefined,
): readonly HomeEntry[] {
  return nodes.flatMap((node) => {
    const icon = node.icon ?? inheritedIcon;
    const own =
      node.screen === undefined
        ? []
        : [
            {
              qualifiedName: node.qualifiedName,
              label: translate(node.label),
              screen: node.screen,
              icon,
            },
          ];
    return [...own, ...entriesOf(node.children, translate, icon)];
  });
}

/** The menu as the start page shows it: entries without a group first, then one group per top-level heading. */
export function homeGroupsOf(
  nodes: readonly NavNode[],
  translate: (label: string) => string,
  query: string,
): readonly HomeGroup[] {
  const wanted = query.trim().toLocaleLowerCase();
  const matches = (entry: HomeEntry): boolean =>
    wanted === "" || entry.label.toLocaleLowerCase().includes(wanted);
  const loose = entriesOf(
    nodes.filter((node) => node.screen !== undefined),
    translate,
    undefined,
  );
  const grouped = nodes
    .filter((node) => node.screen === undefined && node.children.length > 0)
    .map((node) => ({
      title: translate(node.label),
      entries: entriesOf(node.children, translate, node.icon),
    }));
  return [{ title: undefined, entries: loose }, ...grouped]
    .map((group) => ({ ...group, entries: group.entries.filter(matches) }))
    .filter((group) => group.entries.length > 0);
}
