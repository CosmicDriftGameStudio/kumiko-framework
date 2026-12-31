import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

export type ChartSwatchKind = "area" | "line" | "dashed-line";

export function ChartSwatch({
  color,
  swatch,
  className,
}: {
  readonly color: string;
  readonly swatch: ChartSwatchKind;
  readonly className?: string;
}): ReactNode {
  if (swatch === "area") {
    return (
      <span
        aria-hidden="true"
        className={cn("size-2 rounded-[2px]", className)}
        style={{ backgroundColor: color }}
      />
    );
  }
  // A dashed border this short renders as one unbroken stroke, so the dashes are painted.
  if (swatch === "dashed-line") {
    return (
      <span
        aria-hidden="true"
        className={cn("h-0.5 w-4", className)}
        style={{
          backgroundImage: `repeating-linear-gradient(to right, ${color} 0 4px, transparent 4px 6px)`,
        }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn("w-4 border-t-2", className)}
      style={{ borderColor: color }}
    />
  );
}

export function ChartLegend({
  items,
  formatValue,
}: {
  readonly items: readonly {
    readonly key: string;
    /** Defaults to the key; set when the key is prefixed to avoid collisions. */
    readonly testIdKey?: string;
    readonly label: string;
    readonly color: string;
    /** Omitted: no sum next to the label. */
    readonly total?: number;
    /** Display-ready text next to the label, e.g. "yesterday 412"; shown instead of `total`, after the label and a comma. */
    readonly valueText?: string;
    readonly swatch?: ChartSwatchKind;
    readonly className?: string;
  }[];
  readonly formatValue: (value: number) => string;
}): ReactNode {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((item) => (
        <li
          key={item.key}
          data-testid={`chart-legend-${item.testIdKey ?? item.key}`}
          className={cn("flex items-center gap-1.5", item.className)}
        >
          <ChartSwatch color={item.color} swatch={item.swatch ?? "area"} />
          <span>
            {item.label}
            {item.valueText !== undefined && ","}
          </span>
          {item.valueText !== undefined ? (
            // The leading space is collapsed by the flex layout but keeps the copied text readable.
            <span className="tabular-nums text-foreground">{` ${item.valueText}`}</span>
          ) : (
            item.total !== undefined && (
              <span className="tabular-nums text-foreground">{formatValue(item.total)}</span>
            )
          )}
        </li>
      ))}
    </ul>
  );
}

const Y_TICK_COUNT = 3;

export function evenYTickValues(max: number): readonly number[] {
  return Array.from({ length: Y_TICK_COUNT }, (_, i) => (max / (Y_TICK_COUNT - 1)) * i);
}

export function YAxisLabel({ children }: { readonly children: string }): ReactNode {
  return <div className="pb-1 text-[11px] leading-none text-muted-foreground">{children}</div>;
}

export function YTicks({
  values,
  formatValue,
  className,
}: {
  readonly values: readonly number[];
  readonly formatValue: (value: number) => string;
  readonly className?: string;
}): ReactNode {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex flex-col-reverse justify-between text-right text-[11px] tabular-nums text-muted-foreground",
        className,
      )}
    >
      {values.map((value, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static tick list
        <span key={i}>{formatValue(value)}</span>
      ))}
    </div>
  );
}
