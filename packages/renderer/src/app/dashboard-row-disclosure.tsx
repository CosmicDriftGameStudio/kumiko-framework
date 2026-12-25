import type {
  DashboardCustomPanel,
  DashboardPanelDefinition,
  DashboardScreenPanel,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { requestLeave } from "../leave-guard.ts";

type OpenRow = { readonly row: string; readonly headId: string };

type PanelRows = {
  readonly leadIds: ReadonlySet<string>;
  readonly open: OpenRow | undefined;
  readonly toggle: (next: OpenRow) => void;
  readonly release: (headId: string) => void;
};

const PanelRowsContext = createContext<PanelRows | undefined>(undefined);

/** The first head panel of each row speaks for it while the state behind the heads is unknown. */
function leadPanelIds(panels: readonly DashboardPanelDefinition[]): ReadonlySet<string> {
  const rows = new Set<string>();
  const leads = new Set<string>();
  for (const panel of panels) {
    if (panel.kind !== "screen" || panel.collapsed?.actionLabel === undefined) continue;
    if (rows.has(panel.collapsed.row)) continue;
    rows.add(panel.collapsed.row);
    leads.add(panel.id);
  }
  return leads;
}

export function DashboardRowsProvider({
  panels,
  children,
}: {
  readonly panels: readonly DashboardPanelDefinition[];
  readonly children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState<OpenRow>();
  // Closing unmounts the open form, so typed input gets the same question as leaving the screen.
  const toggle = useCallback((next: OpenRow) => {
    requestLeave(() => setOpen((current) => (current?.headId === next.headId ? undefined : next)));
  }, []);
  const release = useCallback((headId: string) => {
    setOpen((current) => (current?.headId === headId ? undefined : current));
  }, []);
  return (
    <PanelRowsContext.Provider value={{ leadIds: leadPanelIds(panels), open, toggle, release }}>
      {children}
    </PanelRowsContext.Provider>
  );
}

export type DashboardRow = {
  readonly actionLabel: string | undefined;
  readonly isLead: boolean;
  readonly isOpen: boolean;
  readonly toggle: () => void;
  readonly release: (headId: string) => void;
};

/** Undefined for a panel that does not fold. */
export function useDashboardRow(
  panel: DashboardScreenPanel | DashboardCustomPanel,
): DashboardRow | undefined {
  const rows = useContext(PanelRowsContext);
  const collapsed = panel.collapsed;
  if (rows === undefined || collapsed === undefined) return undefined;
  const actionLabel = "actionLabel" in collapsed ? collapsed.actionLabel : undefined;
  return {
    actionLabel,
    isLead: rows.leadIds.has(panel.id),
    isOpen:
      actionLabel === undefined ? rows.open?.row === collapsed.row : rows.open?.headId === panel.id,
    toggle: () => rows.toggle({ row: collapsed.row, headId: panel.id }),
    release: rows.release,
  };
}

export function useRowLeadIds(): ReadonlySet<string> | undefined {
  return useContext(PanelRowsContext)?.leadIds;
}
