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

function windowLabel(range: TimelineWindow, locale: string, t: Translate): string {
  const start = utcPlainDate(range.startMs);
  if (range.view === "quarter") {
    return t("kumiko.timeline.quarter-label", {
      quarter: Math.floor((start.month - 1) / 3) + 1,
      year: start.year,
    });
  }
  const options: Intl.DateTimeFormatOptions =
    range.view === "month" ? { month: "long", year: "numeric" } : { year: "numeric" };
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(range.startMs);
}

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
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        size="icon"
        icon="chevron-left"
        ariaLabel={t("kumiko.timeline.previous")}
        onClick={() => onStep(-1)}
      />
      <Button variant="secondary" onClick={onToday}>
        {t("kumiko.timeline.today")}
      </Button>
      <Button
        variant="secondary"
        size="icon"
        icon="chevron-right"
        ariaLabel={t("kumiko.timeline.next")}
        onClick={() => onStep(1)}
      />
      <span className="px-2 text-sm font-medium">
        <Text>{windowLabel(range, locale, t)}</Text>
      </span>
      <div className="ml-auto">
        <ModeSwitch
          value={range.view}
          options={TIMELINE_VIEWS.map((view) => ({
            value: view,
            label: t(VIEW_LABEL_KEYS[view]),
          }))}
          onChange={onViewChange}
          ariaLabel={t("kumiko.timeline.view")}
        />
      </div>
    </div>
  );
}

export function TimelineLaneChips({
  lanes,
  hiddenLaneIds,
  laneLabel,
  t,
  onToggle,
}: {
  readonly lanes: readonly TimelineLane[];
  readonly hiddenLaneIds: ReadonlySet<string>;
  readonly laneLabel: (lane: TimelineLane) => string;
  readonly t: Translate;
  readonly onToggle: (laneId: string) => void;
}): ReactNode {
  const { Button } = usePrimitives();
  return (
    <fieldset
      aria-label={t("kumiko.timeline.lanes")}
      className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0"
    >
      {lanes.map((lane) => {
        const visible = !hiddenLaneIds.has(lane.id);
        return (
          <Button
            key={lane.id}
            size="sm"
            variant={visible ? "secondary" : "ghost"}
            pressed={visible}
            onClick={() => onToggle(lane.id)}
          >
            {laneLabel(lane)}
          </Button>
        );
      })}
    </fieldset>
  );
}

export function TimelineFilterPicker({
  screenId,
  filter,
  value,
  t,
  onChange,
}: {
  readonly screenId: string;
  readonly filter: NonNullable<TimelineScreenDefinition["filter"]>;
  readonly value: string;
  readonly t: Translate;
  readonly onChange: (value: string) => void;
}): ReactNode {
  const { Field, Input } = usePrimitives();
  const allLabel = t("kumiko.timeline.filter.all");
  const id = `timeline-filter-${screenId}`;
  return (
    <div className="max-w-xs">
      <Field id={id} label={t(filter.label)}>
        <Input
          kind="combobox"
          id={id}
          name={filter.payloadKey}
          options={[
            { value: "", label: allLabel },
            ...filter.options.map((option) => ({ value: option.value, label: t(option.label) })),
          ]}
          value={value}
          onChange={onChange}
          placeholder={allLabel}
        />
      </Field>
    </div>
  );
}
