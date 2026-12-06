import {
  TIMELINE_VIEWS,
  type TimelineLane,
  type TimelineScreenDefinition,
  type TimelineView,
} from "@cosmicdrift/kumiko-types/screen";
import type { ReactNode } from "react";
import { type TimelineWindow, utcPlainDate } from "../../app/timeline-range.ts";
import type { Translate } from "../../headless/index.ts";
import { useLocale, usePrimitives } from "../../index.ts";
import { ModeSwitch } from "../widgets/mode-switch.tsx";

const VIEW_LABEL_KEYS: Readonly<Record<TimelineView, string>> = {
  month: "kumiko.timeline.view.month",
  quarter: "kumiko.timeline.view.quarter",
  year: "kumiko.timeline.view.year",
};

const CHIP_CLASS = "rounded-full";

// Quarter and year name their window on the axis and the year arrows; only the month needs its name up here.
function monthLabel(range: TimelineWindow, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(range.startMs);
}

/** Arrows, "today", the month's name and view switch as siblings; the caller supplies the row. */
export function TimelineNavigation({
  range,
  t,
  onStep,
  onToday,
  onViewChange,
}: {
  readonly range: TimelineWindow;
  readonly t: Translate;
  readonly onStep: (direction: -1 | 1) => void;
  readonly onToday: () => void;
  readonly onViewChange: (view: TimelineView) => void;
}): ReactNode {
  const { Button, Text } = usePrimitives();
  const locale = useLocale().locale();
  const year = utcPlainDate(range.startMs).year;
  const yearView = range.view === "year";
  return (
    <>
      {yearView ? (
        <Button
          variant="secondary"
          icon="chevron-left"
          ariaLabel={`${t("kumiko.timeline.previous")} ${year - 1}`}
          onClick={() => onStep(-1)}
        >
          {String(year - 1)}
        </Button>
      ) : (
        <Button
          variant="secondary"
          size="icon"
          icon="chevron-left"
          ariaLabel={t("kumiko.timeline.previous")}
          onClick={() => onStep(-1)}
        />
      )}
      <Button variant="secondary" onClick={onToday}>
        {t("kumiko.timeline.today")}
      </Button>
      {yearView ? (
        <Button
          variant="secondary"
          iconEnd="chevron-right"
          ariaLabel={`${t("kumiko.timeline.next")} ${year + 1}`}
          onClick={() => onStep(1)}
        >
          {String(year + 1)}
        </Button>
      ) : (
        <Button
          variant="secondary"
          size="icon"
          icon="chevron-right"
          ariaLabel={t("kumiko.timeline.next")}
          onClick={() => onStep(1)}
        />
      )}
      {range.view === "month" && (
        <span className="min-w-0 truncate px-1 text-sm font-medium">
          <Text>{monthLabel(range, locale)}</Text>
        </span>
      )}
      <ModeSwitch
        value={range.view}
        options={TIMELINE_VIEWS.map((view) => ({
          value: view,
          label: t(VIEW_LABEL_KEYS[view]),
        }))}
        onChange={onViewChange}
        ariaLabel={t("kumiko.timeline.view")}
      />
    </>
  );
}

export function TimelineLaneChips({
  lanes,
  hiddenLaneIds,
  laneLabel,
  t,
  onToggle,
  onShowOnly,
  onShowAll,
}: {
  readonly lanes: readonly TimelineLane[];
  readonly hiddenLaneIds: ReadonlySet<string>;
  readonly laneLabel: (lane: TimelineLane) => string;
  readonly t: Translate;
  readonly onToggle: (laneId: string) => void;
  /** First pick while every lane shows: narrows the plan to that lane. */
  readonly onShowOnly: (laneId: string) => void;
  readonly onShowAll: () => void;
}): ReactNode {
  const { Button } = usePrimitives();
  const allVisible = lanes.every((lane) => !hiddenLaneIds.has(lane.id));
  return (
    <fieldset
      aria-label={t("kumiko.timeline.lanes")}
      className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0"
    >
      <Button
        size="sm"
        className={CHIP_CLASS}
        variant={allVisible ? "primary" : "secondary"}
        pressed={allVisible}
        onClick={onShowAll}
      >
        {t("kumiko.timeline.allLanes")}
      </Button>
      {lanes.map((lane) => {
        const picked = !allVisible && !hiddenLaneIds.has(lane.id);
        return (
          <Button
            key={lane.id}
            size="sm"
            className={CHIP_CLASS}
            variant={picked ? "primary" : "secondary"}
            pressed={picked}
            onClick={() => (allVisible ? onShowOnly(lane.id) : onToggle(lane.id))}
          >
            {laneLabel(lane)}
          </Button>
        );
      })}
    </fieldset>
  );
}

export function TimelineFilterChips({
  filter,
  value,
  t,
  onChange,
}: {
  readonly filter: NonNullable<TimelineScreenDefinition["filter"]>;
  readonly value: string;
  readonly t: Translate;
  readonly onChange: (value: string) => void;
}): ReactNode {
  const { Button, Text } = usePrimitives();
  const options = [
    { value: "", label: t(filter.allLabel ?? "kumiko.timeline.filter.all") },
    ...filter.options.map((option) => ({ value: option.value, label: t(option.label) })),
  ];
  return (
    <fieldset
      aria-label={t(filter.label)}
      className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0"
    >
      <Text variant="muted">{t(filter.label)}</Text>
      {options.map((option) => (
        <Button
          key={option.value}
          size="sm"
          className={CHIP_CLASS}
          variant={value === option.value ? "primary" : "secondary"}
          pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </fieldset>
  );
}
