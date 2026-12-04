import type { Folder } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { rendererWarn } from "../../dev-console.ts";
import type { NavNode } from "../../headless/index.ts";
import { NAV_ICONS } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { useShellNavIcons, useShellNavStyle } from "./shell-style.tsx";

// Widened alias for the two lookup sites below, which index by the plain
// `string` icon key of the resolved NavNode/TreeAction tree — not the
// closed NavIconKey union NAV_ICONS itself is typed against.
export const NAV_ICON_LOOKUP: Readonly<Record<string, typeof Folder | undefined>> = NAV_ICONS;

// Without an icon only the collapsed rail shows the initial letter; expanded,
// the label stands alone.
export function NavLeadingIcon({
  node,
  active,
  expanded = false,
  nested = false,
  label,
}: {
  node: NavNode;
  active: boolean;
  expanded?: boolean;
  /** A child entry; `navIcons="top-level"` draws icons only on the top level. */
  nested?: boolean;
  /** Only needed for the rail fallback — see below. */
  label?: string;
}): ReactNode {
  const topLevelIcons = useShellNavIcons() === "top-level" && !nested;
  const plain = useShellNavStyle() === "plain" && !topLevelIcons;
  const iconKey = expanded && node.icon === "folder" ? "folder-open" : node.icon;
  const isKnownIcon = iconKey !== undefined && Object.hasOwn(NAV_ICONS, iconKey);
  const NavIcon = iconKey !== undefined && isKnownIcon ? NAV_ICON_LOOKUP[iconKey] : undefined;
  useEffect(() => {
    if (iconKey !== undefined && !isKnownIcon) {
      rendererWarn(
        `[kumiko] Nav entry "${node.qualifiedName}" references icon "${iconKey}", which is not ` +
          `registered in NAV_ICONS — falling back to the dot indicator. Check the icon key spelling.`,
      );
    }
  }, [iconKey, isKnownIcon, node.qualifiedName]);
  if (NavIcon !== undefined) {
    return (
      <NavIcon
        aria-hidden="true"
        className={cn("shrink-0", plain && "hidden group-data-[collapsible=icon]:block")}
      />
    );
  }
  const initial = label?.trim().charAt(0).toUpperCase();
  if (initial === undefined || initial === "") return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "hidden size-4 shrink-0 items-center justify-center font-medium text-xs group-data-[collapsible=icon]:flex",
        active ? "text-sidebar-accent-foreground" : "text-sidebar-foreground/70",
      )}
    >
      {initial}
    </span>
  );
}
