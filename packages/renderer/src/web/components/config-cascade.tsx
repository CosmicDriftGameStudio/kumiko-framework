import type { ConfigCascade, ConfigScope } from "@cosmicdrift/kumiko-framework/engine";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import {
  type CascadeValueRenderer,
  formatLevelValue,
  type OriginTone,
  originOf,
} from "../../config-cascade-origin.tsx";
import {
  type CascadeDisplayLevel,
  CONFIG_SOURCE_LABEL_KEY,
  readCascade,
} from "../../headless/config-cascade-levels.ts";
import { usePrimitives, useTranslation } from "../../index.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip.tsx";

const ORIGIN_CLASS_NAME: Readonly<Record<OriginTone, string>> = {
  own: "text-status-active",
  bad: "text-status-bad",
  muted: "text-muted-foreground",
};

type ConfigCascadeViewProps = {
  readonly cascade: ConfigCascade;
  readonly screenScope: ConfigScope;
  readonly onReset?: (key: string, scope: ConfigScope) => void;
  readonly qualifiedKey?: string;
  readonly required?: boolean;
  readonly renderValue?: CascadeValueRenderer;
  readonly compact?: boolean;
};

export function ConfigCascadeView({
  cascade,
  screenScope,
  onReset,
  qualifiedKey,
  required = false,
  renderValue,
  compact = false,
}: ConfigCascadeViewProps): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();

  // Safety net: callers should already filter malformed cascades, but
  // a missing levels-array (e.g. from a partial mock) shouldn't crash
  // the screen.
  if (!Array.isArray(cascade?.levels)) return null;

  const reading = readCascade(cascade.levels, screenScope);
  const { displayLevels, hasOverride, showsLevels } = reading;

  const origin = originOf(reading, { screenScope, required, renderValue }, t);
  const originClassName = ORIGIN_CLASS_NAME[origin.tone];

  const resetLabel = t(
    screenScope === "system" ? "kumiko.config.cascade.resetToApp" : "kumiko.config.cascade.resetTo",
  );
  const resetButton =
    hasOverride &&
    !reading.isClearedOverride &&
    onReset !== undefined &&
    qualifiedKey !== undefined ? (
      <Button
        variant="ghost"
        size="icon"
        icon="undo"
        ariaLabel={resetLabel}
        title={resetLabel}
        onClick={() => onReset(qualifiedKey, screenScope)}
        testId="config-cascade-reset"
        className="size-6 text-muted-foreground hover:bg-transparent hover:text-foreground"
      />
    ) : null;

  const levelsPanel =
    expanded && showsLevels ? (
      <ul id={panelId} className="flex flex-col gap-0.5 border-l border-border pl-3">
        {displayLevels.map((display) => (
          <CascadeLevelRow
            key={display.level.source}
            display={display}
            {...(renderValue !== undefined && { renderValue })}
          />
        ))}
      </ul>
    ) : null;

  if (compact) {
    return (
      <div className="flex flex-col gap-1 text-xs" data-testid="config-cascade">
        <div className="flex items-center gap-1">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-testid="config-cascade-origin"
                  onClick={showsLevels ? () => setExpanded((v) => !v) : undefined}
                  {...(showsLevels && {
                    "aria-expanded": expanded,
                    ...(expanded && { "aria-controls": panelId }),
                  })}
                  className={cn(
                    "inline-flex size-5 items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    showsLevels ? "cursor-pointer" : "cursor-help",
                    originClassName,
                  )}
                >
                  <Icon name="info" className="size-3.5" />
                  {showsLevels && (
                    <span className="sr-only">
                      {t(
                        expanded
                          ? "kumiko.config.cascade.hideLevels"
                          : "kumiko.config.cascade.showLevels",
                      )}
                    </span>
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>{origin.text}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <span className="sr-only">{origin.text}</span>
          {resetButton}
        </div>
        {levelsPanel}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1 text-xs" data-testid="config-cascade">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
        <span className={cn("inline-flex items-center gap-1.5", originClassName)}>
          {origin.text}
        </span>
        {resetButton}
      </div>
      {showsLevels ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          {...(expanded && { "aria-controls": panelId })}
          className="inline-flex cursor-pointer items-center gap-1 self-start rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Icon
            name="chevron-right"
            className={cn(
              "size-3.5 transition-transform motion-reduce:transition-none",
              expanded && "rotate-90",
            )}
          />
          {t(expanded ? "kumiko.config.cascade.hideLevels" : "kumiko.config.cascade.showLevels")}
        </button>
      ) : null}
      {levelsPanel}
    </div>
  );
}

function CascadeLevelRow({
  display,
  renderValue,
}: {
  display: CascadeDisplayLevel;
  renderValue?: CascadeValueRenderer;
}): ReactNode {
  const t = useTranslation();
  const { level } = display;
  return (
    <li
      className={cn(
        "flex items-baseline gap-3",
        level.isActive ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <span className="w-28 shrink-0">{t(CONFIG_SOURCE_LABEL_KEY[display.badgeSource])}</span>
      <span className={cn(level.isActive && "font-medium")}>
        {formatLevelValue(level.value, level.hasValue, t, renderValue)}
      </span>
      {level.isActive ? (
        <span className="text-primary">{t("kumiko.config.cascade.activeMarker")}</span>
      ) : null}
    </li>
  );
}
