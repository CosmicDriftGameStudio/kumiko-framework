import { Children, createContext, type ReactNode, useContext } from "react";
import type { MetricBandProps, MetricProps } from "../../index.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { StatCard } from "../widgets/stat.tsx";
import { useIsBelowSmViewport } from "./use-narrow-viewport.ts";

// Two tiles per row on phones, then wrapping rows whose tiles share the full width; an odd last tile takes its row, so a narrow container (a drawer) never leaves a gap.
const METRIC_TILE_GRID_CLASSES =
  "grid grid-cols-2 gap-2 sm:gap-3 [&>:last-child:nth-child(odd)]:col-span-full md:flex md:flex-wrap md:[&>*]:min-w-[min(12rem,100%)] md:[&>*]:flex-1";

const InsideMetricBandContext = createContext<"none" | "band" | "flat">("none");

// The screen-form column already insets and spaces its children; a band in its
// header region must not add its own padding on top. DefaultCard resets this
// to false because a card body is a different inset surface.
export const InsideScreenFormColumnContext = createContext(false);

// Band column counts follow the board: 2 below md, 3 below lg, 5 from lg.
export function DefaultMetricBand({
  lead,
  subtitle,
  children,
  testId,
  tiles,
  splitPart,
  flush,
  flat,
}: MetricBandProps): ReactNode {
  const insideScreenFormColumn = useContext(InsideScreenFormColumnContext);
  const hasMetrics = Children.toArray(children).length > 0;
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col gap-3",
        !insideScreenFormColumn && flush !== true && "px-6 pb-4 pt-3.5 max-sm:px-4",
        splitPart === "lead" && "pb-0",
        splitPart === "tiles" && "pt-3",
      )}
      data-testid={testId}
    >
      {lead !== undefined && <div data-kumiko-layout="metric-band-lead">{lead}</div>}
      {subtitle !== undefined && (
        <div className="flex flex-wrap items-center gap-x-2 text-[13px] text-foreground-secondary [&_a]:text-primary">
          {subtitle}
        </div>
      )}
      {hasMetrics &&
        (tiles === true ? (
          <div className={METRIC_TILE_GRID_CLASSES}>{children}</div>
        ) : (
          <InsideMetricBandContext.Provider value={flat === true ? "flat" : "band"}>
            <dl
              className={cn(
                "m-0",
                flat === true
                  ? "flex flex-wrap gap-x-8 gap-y-3"
                  : "grid grid-cols-2 gap-6 md:grid-cols-3 lg:grid-cols-5",
              )}
            >
              {children}
            </dl>
          </InsideMetricBandContext.Provider>
        ))}
    </div>
  );
}

// Below sm the narrow sub line replaces the regular one (board phone metrics are shorter).
function useMetricSub({ sub, narrowSub }: MetricProps): {
  readonly sub: string | undefined;
  readonly beside: boolean;
} {
  const narrow = useIsBelowSmViewport();
  const beside = narrow && narrowSub !== undefined;
  return { sub: beside ? narrowSub : sub, beside };
}

function MetricTile(props: MetricProps): ReactNode {
  const { label, value, testId, onPress, tone, icon, emphasize } = props;
  // The phone's short sub line ("of 2,850") stands beside the value like the board; the full one sits below.
  const { sub, beside: subBeside } = useMetricSub(props);
  const card = (
    <StatCard
      label={label}
      value={value}
      boardPadding
      {...(emphasize === true && { emphasize: true })}
      {...(sub !== undefined && { sub, subBelow: !subBeside })}
      {...(onPress !== undefined && { navigable: true })}
      {...(icon !== undefined && { icon: <Icon name={icon} className="size-4" /> })}
      {...(tone !== undefined && { tone })}
      {...(testId !== undefined && { testId })}
    />
  );
  return onPress !== undefined ? (
    <button type="button" className="text-left" onClick={onPress}>
      {card}
    </button>
  ) : (
    card
  );
}

export function DefaultMetric(props: MetricProps): ReactNode {
  const bandStyle = useContext(InsideMetricBandContext);
  const { sub } = useMetricSub(props);
  if (props.tile === true) return <MetricTile {...props} />;
  const { label, value, testId, onPress } = props;
  const item = (
    <div
      data-testid={testId}
      className={cn("flex min-w-0 flex-col gap-0.5", onPress !== undefined && "cursor-pointer")}
      {...(onPress !== undefined && { onClick: onPress })}
    >
      <dt
        className="text-xs text-muted-foreground"
        data-testid={testId !== undefined ? `${testId}-label` : undefined}
      >
        {label}
      </dt>
      <dd
        className={cn(
          "m-0 tabular-nums text-foreground",
          bandStyle === "flat" ? "text-[17px] font-semibold" : "text-base font-medium",
        )}
        data-testid={testId !== undefined ? `${testId}-value` : undefined}
      >
        {onPress !== undefined ? (
          <button type="button" className="text-left hover:underline">
            {value}
          </button>
        ) : (
          value
        )}
        {sub !== undefined && (
          <span
            className="block text-xs font-normal text-muted-foreground"
            data-testid={testId !== undefined ? `${testId}-sub` : undefined}
          >
            {sub}
          </span>
        )}
      </dd>
    </div>
  );
  return bandStyle !== "none" ? item : <dl className="m-0">{item}</dl>;
}
