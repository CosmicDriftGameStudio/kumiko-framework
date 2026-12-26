import type { NavBadgeDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { lastSegment } from "../app/qn.ts";
import type { HomeGroup } from "./home-groups.ts";
import type { StackRoute } from "./navigation-stack.ts";
import { HOME_SCREEN_ID } from "./shell-shared.ts";

export type BottomBarItem = {
  readonly screenId: string;
  readonly label: string;
  readonly icon?: string | undefined;
  readonly badge?: NavBadgeDefinition | undefined;
  /** The "More" sheet groups its entries under these headings. */
  readonly section?: string | undefined;
};

export type BottomBarConfig = {
  /** The areas with a button of their own, the start page among them. */
  readonly items: readonly BottomBarItem[];
  /** Everything else, behind "More". */
  readonly more: readonly BottomBarItem[];
};

export const MORE_AREA = "__more";

/** The bar of an app: its start page, the listed screens the user's menu holds, and "More" with the rest and the account page. Undefined without a start entry or without any listed screen. */
export function bottomBarConfigOf(
  groups: readonly HomeGroup[],
  listed: readonly string[],
  account: BottomBarItem,
): BottomBarConfig | undefined {
  const entries = groups.flatMap((group) =>
    group.entries.map((entry) => ({
      home: entry.home,
      screenId: lastSegment(entry.screen),
      label: entry.label,
      icon: entry.icon,
      badge: entry.badge,
      section: group.title,
    })),
  );
  const home = entries.find((entry) => entry.home);
  const areas = listed.flatMap((id) =>
    entries.filter((entry) => !entry.home && entry.screenId === id),
  );
  if (home === undefined || areas.length === 0) return undefined;
  return {
    items: [{ ...home, screenId: HOME_SCREEN_ID }, ...areas],
    more: [...entries.filter((entry) => !entry.home && !listed.includes(entry.screenId)), account],
  };
}

function screenOf(route: StackRoute | undefined): string | undefined {
  return route?.name === "screen" ? route.params.screenId : undefined;
}

/** The area a stack belongs to: what was opened straight from the start page decides. */
export function areaOf(stack: readonly StackRoute[], config: BottomBarConfig): string {
  const opened = screenOf(stack[1]);
  if (opened === undefined) return HOME_SCREEN_ID;
  if (config.items.some((item) => item.screenId === opened)) return opened;
  return config.more.some((item) => item.screenId === opened) ? MORE_AREA : HOME_SCREEN_ID;
}

let openedAreas = 0;

/** A key of its own per opening: with a repeated key the page would keep its old state, such as an open subpage. */
function rootPagesOf(screenId: string): readonly StackRoute[] {
  return screenId === HOME_SCREEN_ID
    ? []
    : [{ key: `area-${screenId}-${++openedAreas}`, name: "screen", params: { screenId } }];
}

/** The stack after a tap on the bar. Leaving an area keeps its pages for the way back to it, a second tap on the open area returns to its first page. */
export function stackAfterSwitch({
  stack,
  memory,
  from,
  to,
  isForm,
}: {
  readonly stack: readonly StackRoute[];
  readonly memory: Map<string, readonly StackRoute[]>;
  readonly from: string;
  readonly to: string;
  /** A form is not kept for the way back; with unsaved input its leave guard asks before the switch happens. */
  readonly isForm: (route: StackRoute) => boolean;
}): readonly StackRoute[] {
  const [home, ...above] = stack;
  const formAt = above.findIndex(isForm);
  memory.set(from, formAt === -1 ? above : above.slice(0, formAt));
  const root = above[0];
  const kept = from !== to ? memory.get(to) : screenOf(root) === to && root ? [root] : undefined;
  const next = kept === undefined || kept.length === 0 ? rootPagesOf(to) : kept;
  const start: StackRoute = home ?? {
    key: "screen-home",
    name: "screen",
    params: { screenId: HOME_SCREEN_ID },
  };
  return [start, ...next];
}
