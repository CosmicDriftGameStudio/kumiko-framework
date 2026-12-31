import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { chartColor, percent, valueAt } from "./chart-data.ts";
import type { ChartSwatchKind } from "./chart-parts.tsx";
import { ChartTooltipRow } from "./chart-tooltip.tsx";
import { STACKED_AREA_PLOT_HEIGHT_CLASS } from "./stacked-area-geometry.ts";
import type { StackedAreaModel } from "./stacked-area-model.ts";

const TOOLTIP_WIDTH_REM = 14;
const TOOLTIP_OFFSET_PX = 8;

type TooltipRow = {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly swatch: ChartSwatchKind;
  readonly value: number;
};

function buildTooltipRows(m: StackedAreaModel, tooltipAtMs: number): readonly TooltipRow[] {
  const { tones, colors } = m.props;
  const { series, lines } = m.win;
  const { linePaths } = m.geometry;
  return [
    ...series.map(
      (s, i): TooltipRow => ({
        key: s.key,
        label: s.label,
        color: chartColor(s.key, i, tones, colors),
        swatch: "area",
        value: valueAt(s, tooltipAtMs),
      }),
    ),
    ...lines.flatMap((line, li): readonly TooltipRow[] => {
      const value = line.points.find((p) => p.atMs === tooltipAtMs)?.value;
      return value === null || value === undefined
        ? []
        : [
            {
              key: line.key,
              label: line.label,
              color: linePaths[li]?.color ?? "var(--color-foreground)",
              swatch: line.dashed === true ? "dashed-line" : "line",
              value,
            },
          ];
    }),
  ];
}

function renderTooltipCard(m: StackedAreaModel, tooltipAtMs: number): ReactNode {
  const tooltipFraction = m.win.fractionOf(tooltipAtMs);
  const tooltipOnLeft = tooltipFraction > 0.5;
  const tooltipEdge = `${percent(tooltipFraction)} ${tooltipOnLeft ? "-" : "+"} ${TOOLTIP_OFFSET_PX}px`;
  const tooltipLeft = tooltipOnLeft
    ? `max(0px, calc(${tooltipEdge} - ${TOOLTIP_WIDTH_REM}rem))`
    : `max(0px, min(calc(${tooltipEdge}), calc(100% - ${TOOLTIP_WIDTH_REM}rem)))`;
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 w-px bg-foreground/40"
        style={{ left: percent(tooltipFraction) }}
      />
      <div
        data-testid="chart-tooltip"
        data-side={tooltipOnLeft ? "left" : "right"}
        className="pointer-events-none absolute top-2 z-10 rounded-md border bg-popover p-2 text-xs text-popover-foreground shadow-sm"
        style={{ left: tooltipLeft, width: `min(${TOOLTIP_WIDTH_REM}rem, 100%)` }}
      >
        <div className="mb-1 font-medium">{m.win.formatBucket(tooltipAtMs)}</div>
        {buildTooltipRows(m, tooltipAtMs).map((row) => (
          <ChartTooltipRow
            key={row.key}
            color={row.color}
            swatch={row.swatch}
            label={row.label}
            value={m.props.formatValue(row.value)}
          />
        ))}
      </div>
    </>
  );
}

export function renderTooltipOverlay(m: StackedAreaModel): ReactNode {
  const { activeKey, plotProps } = m.tooltip;
  return (
    <div
      {...plotProps}
      data-testid="chart-tooltip-overlay"
      className={cn("absolute inset-x-0 top-0", STACKED_AREA_PLOT_HEIGHT_CLASS)}
    >
      {activeKey !== undefined && renderTooltipCard(m, activeKey)}
    </div>
  );
}
