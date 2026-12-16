import type {
  DashboardPanelDefinition,
  DashboardStatGroupLink,
  DashboardStatPanel,
  NavIconKey,
} from "@cosmicdrift/kumiko-framework/ui-types";

/** Loose `stat` panels that follow each other share one tile grid, like the children of a stat-group. */
export type DashboardBlock =
  | {
      readonly kind: "stats";
      readonly id: string;
      readonly label: string | undefined;
      readonly iconKey: NavIconKey | undefined;
      readonly columns: number | undefined;
      readonly stats: readonly DashboardStatPanel[];
      /** Where a tile without a target of its own opens: the group's link. */
      readonly link: DashboardStatGroupLink | undefined;
      readonly gate: DashboardPanelDefinition | undefined;
    }
  | { readonly kind: "panel"; readonly panel: DashboardPanelDefinition };

export function dashboardBlocksOf(
  panels: readonly DashboardPanelDefinition[],
): readonly DashboardBlock[] {
  const blocks: DashboardBlock[] = [];
  for (const panel of panels) {
    if (panel.kind === "stat-group") {
      blocks.push({
        kind: "stats",
        id: panel.id,
        label: panel.label,
        iconKey: panel.iconKey,
        columns: panel.columns,
        stats: panel.stats,
        link: panel.link,
        gate: panel,
      });
      continue;
    }
    if (panel.kind !== "stat") {
      blocks.push({ kind: "panel", panel });
      continue;
    }
    const last = blocks.at(-1);
    if (last?.kind === "stats" && last.gate === undefined) {
      blocks[blocks.length - 1] = { ...last, stats: [...last.stats, panel] };
      continue;
    }
    blocks.push({
      kind: "stats",
      id: panel.id,
      label: undefined,
      iconKey: undefined,
      columns: undefined,
      stats: [panel],
      link: undefined,
      gate: undefined,
    });
  }
  return blocks;
}
