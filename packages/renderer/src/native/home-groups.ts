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

/** The menu as the start page shows it, in schema order: a run of entries outside any group is one group without a heading. */
export function homeGroupsOf(
  nodes: readonly NavNode[],
  translate: (label: string) => string,
  query: string,
): readonly HomeGroup[] {
  const wanted = query.trim().toLocaleLowerCase();
  const matches = (entry: HomeEntry): boolean =>
    wanted === "" || entry.label.toLocaleLowerCase().includes(wanted);
  const groups: HomeGroup[] = [];
  for (const node of nodes) {
    if (node.screen === undefined) {
      if (node.children.length === 0) continue;
      groups.push({
        title: translate(node.label),
        entries: entriesOf(node.children, translate, node.icon),
      });
      continue;
    }
    const entries = entriesOf([node], translate, undefined);
    const last = groups.at(-1);
    if (last !== undefined && last.title === undefined) {
      groups[groups.length - 1] = { title: undefined, entries: [...last.entries, ...entries] };
    } else {
      groups.push({ title: undefined, entries });
    }
  }
  return groups
    .map((group) => ({ ...group, entries: group.entries.filter(matches) }))
    .filter((group) => group.entries.length > 0);
}
