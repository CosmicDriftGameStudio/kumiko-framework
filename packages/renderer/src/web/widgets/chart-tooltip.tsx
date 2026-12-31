import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { percent } from "./chart-data.ts";
import { ChartSwatch, type ChartSwatchKind } from "./chart-parts.tsx";

/** Card at a horizontal position of the plot; past the middle it opens to the left. */
export function ChartTooltip({
  fraction,
  children,
  ...attributes
}: {
  readonly fraction: number;
  readonly "data-testid"?: string;
  readonly children: ReactNode;
}): ReactNode {
  const opensLeft = fraction > 0.5;
  // The spacer shrinks before the card does, so a wide card moves off its anchor instead of leaving the plot.
  const spacer = <div style={{ flexBasis: percent(opensLeft ? 1 - fraction : fraction) }} />;
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start",
        opensLeft && "justify-end",
      )}
    >
      {!opensLeft && spacer}
      <div
        {...attributes}
        role="tooltip"
        className="max-w-full shrink-0 rounded border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow"
      >
        {children}
      </div>
      {opensLeft && spacer}
    </div>
  );
}

export function ChartTooltipRow({
  color,
  swatch,
  label,
  value,
}: {
  readonly color: string;
  readonly swatch: ChartSwatchKind;
  readonly label: string;
  readonly value: string;
}): ReactNode {
  return (
    <div className="flex items-center gap-1.5">
      <ChartSwatch color={color} swatch={swatch} className="shrink-0" />
      <span className="min-w-0 truncate text-muted-foreground">{label}</span>
      <span className="ml-auto whitespace-nowrap tabular-nums">{value}</span>
    </div>
  );
}
