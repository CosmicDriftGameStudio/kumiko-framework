import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { AppSchema } from "../app/feature-schema.ts";
import { qualifyScreenId } from "../app/qualify-screen-id.ts";
import { findOwnerFeature } from "../app/screen-lookup.ts";
import type { NavNode } from "../headless/index.ts";

export type HomeEntry = {
  readonly qualifiedName: string;
  readonly label: string;
  readonly screen: string;
  readonly icon: string | undefined;
  readonly badge: NavNode["badge"];
  readonly home: boolean;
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
              badge: node.badge,
              home: node.home === true,
            },
          ];
    return [...own, ...entriesOf(node.children, translate, icon)];
  });
}

function labelMatches(label: string, query: string): boolean {
  const wanted = query.trim().toLocaleLowerCase();
  return wanted === "" || label.toLocaleLowerCase().includes(wanted);
}

/** The menu as the start page shows it, in schema order: a run of entries outside any group is one group without a heading. */
export function homeGroupsOf(
  nodes: readonly NavNode[],
  translate: (label: string) => string,
  query: string,
  hiddenQualifiedName?: string,
): readonly HomeGroup[] {
  const matches = (entry: HomeEntry): boolean =>
    entry.qualifiedName !== hiddenQualifiedName && labelMatches(entry.label, query);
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

export type HomeDashboard = {
  readonly entry: HomeEntry;
  readonly featureName: string;
  readonly screen: DashboardScreenDefinition;
};

/** The start page's dashboard: the first visible menu entry (menu order) flagged `home`, when its screen is a dashboard; anything else keeps the menu as start page. */
export function homeDashboardOf(
  nodes: readonly NavNode[],
  app: Pick<AppSchema, "features">,
  translate: (label: string) => string,
): HomeDashboard | undefined {
  const entry = entriesOf(nodes, translate, undefined).find((candidate) => candidate.home);
  if (entry === undefined) return undefined;
  const owner = findOwnerFeature(app.features, entry.screen);
  const screen = owner?.screens.find(
    (candidate) => qualifyScreenId(owner.featureName, candidate.id) === entry.screen,
  );
  return owner !== undefined && screen?.type === "dashboard"
    ? { entry, featureName: owner.featureName, screen }
    : undefined;
}

/** What the wide layout shows first: the home dashboard, else the menu's first entry; undefined for an empty menu. */
export function startEntryOf(
  nodes: readonly NavNode[],
  translate: (label: string) => string,
  home: HomeDashboard | undefined,
): HomeEntry | undefined {
  return sidebarGroupsOf(nodes, translate, "", home)[0]?.entries[0];
}

/** The sidebar's menu: the home dashboard's entry leads the first loose group, the rest as the start page lists it. */
export function sidebarGroupsOf(
  nodes: readonly NavNode[],
  translate: (label: string) => string,
  query: string,
  home: HomeDashboard | undefined,
): readonly HomeGroup[] {
  const rest = homeGroupsOf(nodes, translate, query, home?.entry.qualifiedName);
  if (home === undefined || !labelMatches(home.entry.label, query)) return rest;
  const [first, ...others] = rest;
  if (first !== undefined && first.title === undefined) {
    return [{ title: undefined, entries: [home.entry, ...first.entries] }, ...others];
  }
  return [{ title: undefined, entries: [home.entry] }, ...rest];
}
