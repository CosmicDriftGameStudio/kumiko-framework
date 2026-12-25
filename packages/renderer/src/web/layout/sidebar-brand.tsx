// SidebarBrand — logo tile, name and subtitle for DefaultAppShell's `brand`
// slot. Look only, no team-switch dropdown: an app usually has one identity;
// apps that need switching wrap their own dropdown around it and set
// `collapsible`.

import { ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

/** Space around the shell's `brand`: its left edge meets the nav icons'. */
export function SidebarBrandRow({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="px-2 pt-3 pb-4 empty:hidden group-data-[collapsible=icon]:px-0 group-data-[focus-rail]/focus-rail:pt-0">
      {children}
    </div>
  );
}

export type SidebarBrandProps = {
  /** Workspace/app name (bold, first line). */
  readonly name: string;
  /** Second line — plan, tagline, or tenant (small, dimmed). */
  readonly plan?: string;
  /** The tile typically contains a Lucide icon. Without it the expanded sidebar shows the name
   *  only; the icon rail shows the name's first character. */
  readonly logo?: ReactNode;
  /** Shows the ChevronsUpDown icon only when the app wraps the brand in a
   *  dropdown. Default false: without a dropdown, the chevron misleadingly
   *  suggests a menu that does not open. */
  readonly collapsible?: boolean;
};

export function SidebarBrand({
  name,
  plan,
  logo,
  collapsible = false,
}: SidebarBrandProps): ReactNode {
  return (
    <div className="flex items-center gap-2.5 group-data-[collapsible=icon]:justify-center">
      <div
        data-kumiko-layout="sidebar-brand-tile"
        className={cn(
          "size-7 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sm font-semibold text-sidebar-primary-foreground group-data-[focus-rail]/focus-rail:size-8 group-data-[focus-rail]/focus-rail:rounded-md",
          logo === undefined
            ? "hidden group-data-[collapsible=icon]:flex group-data-[focus-rail]/focus-rail:flex"
            : // A logo element that draws nothing leaves only the initial: same as no logo.
              "flex has-[>[data-brand-initial]:only-child]:hidden group-data-[collapsible=icon]:flex! group-data-[focus-rail]/focus-rail:flex!",
        )}
      >
        {logo}
        <span data-brand-initial className={cn(logo !== undefined && "hidden only:inline")}>
          {name.charAt(0)}
        </span>
      </div>
      <div className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate text-sm font-semibold text-sidebar-foreground">{name}</span>
        {plan !== undefined && <span className="truncate text-xs text-sidebar-muted">{plan}</span>}
      </div>
      {collapsible && (
        <ChevronsUpDown className="ml-auto size-4 text-sidebar-muted group-data-[collapsible=icon]:hidden" />
      )}
    </div>
  );
}
