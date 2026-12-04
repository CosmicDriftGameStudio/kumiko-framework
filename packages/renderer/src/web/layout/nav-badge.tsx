import { createContext, type ReactNode, useContext } from "react";
import type { NavNode } from "../../headless/index.ts";
import { lastSegment, useQuery } from "../../index.ts";
import { CountPill } from "../primitives/data-table-cell.tsx";

export const EMPTY_BADGES: ReadonlyMap<string, ReactNode> = new Map();
export const NavBadgesContext = createContext<ReadonlyMap<string, ReactNode>>(EMPTY_BADGES);

// The runtime badge slot is keyed by the bare nav ID. With no entry it
// renders nothing, avoiding layout shift. shrink-0 and ml-auto move it to the
// right edge while the truncated label gives up space.
// The declared count badge belongs on the row whether or not it is clickable.
// The runtime badge slot is keyed by the bare nav ID, so it stays on screen/target
// leaves: a container that shares its last segment with a leaf must not show the
// leaf's badge.
export function NavBadge({ node }: { readonly node: NavNode }): ReactNode {
  const badges = useContext(NavBadgesContext);
  const isLeaf = node.screen !== undefined || node.target !== undefined;
  const badge = isLeaf ? badges.get(lastSegment(node.qualifiedName)) : undefined;
  return (
    <>
      {node.badge !== undefined && <NavCountBadge badge={node.badge} />}
      {badge !== undefined && <span className="ml-auto shrink-0">{badge}</span>}
    </>
  );
}

// The query runs with the viewer's own rights: an error or a missing right shows no pill.
function NavCountBadge({ badge }: { readonly badge: NonNullable<NavNode["badge"]> }): ReactNode {
  const { data, error } = useQuery<Readonly<Record<string, unknown>>>(
    badge.query,
    {},
    { live: true },
  );
  const count = data?.[badge.field];
  if (error !== null || typeof count !== "number" || !(count > 0)) return null;
  return (
    <span className="ml-auto shrink-0 group-data-[collapsible=icon]:hidden">
      <CountPill count={count} tone={badge.tone} />
    </span>
  );
}
