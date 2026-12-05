import type { ListBadgeTone } from "@cosmicdrift/kumiko-types/screen";
import { ChevronDown } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import type { DataTableDateRangeFacet, DataTableFacet, DataTableFacetChip } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { Badge } from "../ui/badge.tsx";
import { Button as UiButton } from "../ui/button.tsx";
import { type StatusBadgeTone, TONE_PILL, TONE_TEXT } from "../widgets/status-badge.tsx";
import { LIST_BADGE_TONE } from "./data-table-cell.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu.tsx";
import "../react-css-custom-properties.ts";
import { DefaultButton } from "./button.tsx";
import { FacetSearchFilter } from "./facet-search-filter.tsx";
import { FACET_PILL_CLASSES, FacetTriggerLabel } from "./facet-trigger-label.tsx";

// ---- DataTable (shadcn: Table) ----

function sameValueSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

// "All" (no values) always stays; with hideEmpty an entry at 0 only stays while it is the active selection.
function visibleChips(
  facet: DataTableFacet,
  selected: readonly string[],
): readonly DataTableFacetChip[] {
  return (facet.chips ?? []).filter(
    (chip) =>
      facet.hideEmpty !== true ||
      chip.values.length === 0 ||
      chip.count !== 0 ||
      sameValueSet(selected, chip.values),
  );
}

// Pressing the active chip of a facet without "All" chip unselects it, when nothing forces a choice.
function nextChipSelection(
  chip: DataTableFacetChip,
  selected: readonly string[],
  deselectable: boolean,
): readonly string[] {
  return deselectable && sameValueSet(selected, chip.values) ? [] : chip.values;
}

// Single-choice chip row for a facet with `chips`: a chip is pressed while the
// current selection equals its values, a click replaces the selection.
function FacetChips({
  facet,
  selected,
  onChange,
  deselectable,
}: {
  facet: DataTableFacet;
  selected: readonly string[];
  onChange: (field: string, values: readonly string[]) => void;
  deselectable: boolean;
}): ReactNode {
  const chips = visibleChips(facet, selected);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a <fieldset> brings browser default borders/legend layout the chip row must not have
    <div
      role="group"
      aria-label={facet.label}
      className="flex flex-wrap items-center gap-1.5"
      data-testid={`facet-${facet.field}`}
    >
      {chips.map((chip) => (
        <DefaultButton
          key={chip.id}
          variant="secondary"
          size="sm"
          pressed={sameValueSet(selected, chip.values)}
          onClick={() => onChange(facet.field, nextChipSelection(chip, selected, deselectable))}
          testId={`facet-${facet.field}-${chip.id}`}
          className="rounded-full"
        >
          {chip.tone !== undefined && <ToneDot tone={chip.tone} />}
          {chip.label}
          {facet.showCounts === true && chip.count !== undefined && (
            <span className="tabular-nums text-muted-foreground">{chip.count}</span>
          )}
        </DefaultButton>
      ))}
    </div>
  );
}

function toneOf(tone: ListBadgeTone | undefined): StatusBadgeTone | undefined {
  return tone === undefined ? undefined : LIST_BADGE_TONE[tone];
}

function ToneDot({ tone }: { readonly tone: ListBadgeTone }): ReactNode {
  const statusTone = toneOf(tone);
  if (statusTone === undefined) return null;
  return (
    <span
      aria-hidden="true"
      data-facet-chip-tone={tone}
      className={cn("size-1.5 shrink-0 rounded-full bg-current", TONE_TEXT[statusTone])}
    />
  );
}

// Segment toggle: one button group, the selected segment takes its option's tone pill.
function FacetSegment({
  facet,
  selected,
  onChange,
  deselectable,
}: {
  facet: DataTableFacet;
  selected: readonly string[];
  onChange: (field: string, values: readonly string[]) => void;
  deselectable: boolean;
}): ReactNode {
  const chips = visibleChips(facet, selected);
  return (
    <fieldset
      aria-label={facet.label}
      className="ml-auto inline-flex w-fit overflow-hidden rounded-md border border-border"
    >
      {chips.map((chip) => {
        const checked = sameValueSet(selected, chip.values);
        const statusTone = toneOf(chip.tone);
        return (
          <button
            key={chip.id}
            type="button"
            aria-pressed={checked}
            onClick={() => onChange(facet.field, nextChipSelection(chip, selected, deselectable))}
            className={cn(
              "whitespace-nowrap border-l border-border px-3 py-1.5 text-sm first:border-l-0",
              "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              checked
                ? cn(
                    "font-semibold",
                    statusTone === undefined ? "bg-primary/10 text-primary" : TONE_PILL[statusTone],
                  )
                : "bg-transparent font-medium text-foreground hover:bg-accent",
            )}
          >
            {chip.label}
          </button>
        );
      })}
    </fieldset>
  );
}

// Single-choice dropdown for a chips facet with display "select": the trigger names the
// active entry, and turns primary-bordered once a chip other than the empty selection is on.
function FacetSelect({
  facet,
  selected,
  onChange,
  dense,
  pill,
}: {
  facet: DataTableFacet;
  selected: readonly string[];
  onChange: (field: string, values: readonly string[]) => void;
  dense: boolean;
  pill: boolean;
}): ReactNode {
  const chips = visibleChips(facet, selected);
  const isFiltered = selected.length > 0;
  // A stale URL can name an entry the facet does not offer; showing "all" then would misstate the list.
  const active =
    chips.find((chip) => sameValueSet(selected, chip.values)) ??
    (isFiltered ? undefined : chips[0]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <UiButton
          variant="outline"
          size="sm"
          className={cn(
            "h-9",
            dense && "border-border-strong px-2.5",
            pill && FACET_PILL_CLASSES,
            isFiltered && "border-primary",
          )}
          data-testid={`facet-${facet.field}`}
        >
          {/* Key grey, value in foreground; a set filter turns the value primary. */}
          <span className="text-muted-foreground">
            {active === undefined || !isFiltered ? facet.label : `${facet.label}: `}
          </span>
          {active !== undefined && isFiltered && (
            <span
              data-testid={`facet-${facet.field}-value`}
              className={isFiltered ? "font-medium text-primary" : "text-foreground"}
            >
              {active.label}
            </span>
          )}
          <ChevronDown className="text-muted-foreground" />
        </UiButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-56 overflow-y-auto"
      >
        <DropdownMenuRadioGroup
          value={active?.id ?? ""}
          onValueChange={(id: string) => {
            if (id === active?.id) return;
            const chip = chips.find((candidate) => candidate.id === id);
            if (chip !== undefined) onChange(facet.field, chip.values);
          }}
        >
          {chips.map((chip) => (
            <Fragment key={chip.id}>
              <DropdownMenuRadioItem
                value={chip.id}
                data-testid={`facet-${facet.field}-${chip.id}`}
              >
                <span className="flex-1">{chip.label}</span>
                {facet.showCounts === true && chip.count !== undefined && (
                  <span className="ml-auto pl-4 tabular-nums text-muted-foreground">
                    {chip.count}
                  </span>
                )}
              </DropdownMenuRadioItem>
              {chip.separatorAfter === true && <DropdownMenuSeparator />}
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Faceted filter dropdown: outline button (like shadcn's "Columns" toggle) +
// multi-select checkboxes. Active selection -> count badge on the button.
export function FacetFilter({
  facet,
  selected,
  onChange,
  deselectable = false,
  dense = false,
  pill = false,
}: {
  facet: DataTableFacet;
  selected: readonly string[];
  onChange: (field: string, values: readonly string[]) => void;
  /** Chip and segment facets: pressing the active chip clears the selection (set when there is no "All" chip and no default). */
  deselectable?: boolean;
  /** Toolbar of a scrollBody table: h32 with the stronger border. */
  dense?: boolean;
  /** Compact pill trigger for the dropdown facets: rounded, auto width. */
  pill?: boolean;
}): ReactNode {
  const toggle = (value: string, checked: boolean): void => {
    const next = checked ? [...selected, value] : selected.filter((v) => v !== value);
    onChange(facet.field, next);
  };
  if (facet.chips !== undefined && facet.display === "segment") {
    return (
      <FacetSegment
        facet={facet}
        selected={selected}
        onChange={onChange}
        deselectable={deselectable}
      />
    );
  }
  if (facet.chips !== undefined && facet.display === "select") {
    return (
      <FacetSelect
        facet={facet}
        selected={selected}
        onChange={onChange}
        dense={dense}
        pill={pill}
      />
    );
  }
  if (facet.chips !== undefined) {
    return (
      <FacetChips
        facet={facet}
        selected={selected}
        onChange={onChange}
        deselectable={deselectable}
      />
    );
  }
  if (facet.onSearchChange !== undefined) {
    return (
      <FacetSearchFilter
        facet={facet}
        onSearchChange={facet.onSearchChange}
        selected={selected}
        onChange={onChange}
        dense={dense}
        pill={pill}
      />
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <UiButton
          variant="outline"
          size="sm"
          className={cn("h-9", dense && "border-border-strong px-2.5", pill && FACET_PILL_CLASSES)}
          data-testid={`facet-${facet.field}`}
        >
          {selected.length === 0 ? <FacetTriggerLabel label={facet.label} /> : facet.label}
          {selected.length > 0 && (
            <Badge variant="secondary" className="ml-1 rounded-sm px-1 font-normal tabular-nums">
              {selected.length}
            </Badge>
          )}
          <ChevronDown className="text-muted-foreground" />
        </UiButton>
      </DropdownMenuTrigger>
      {/* Radix exposes the room left in the viewport; without the cap a long
          option list runs off-screen and the lower options are unreachable. */}
      <DropdownMenuContent
        align="start"
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-44 overflow-y-auto"
      >
        {facet.options.map((opt) => (
          <DropdownMenuCheckboxItem
            key={opt.value}
            checked={selected.includes(opt.value)}
            onCheckedChange={(checked: boolean) => toggle(opt.value, checked)}
            onSelect={(e: Event) => e.preventDefault()}
            data-testid={`facet-${facet.field}-${opt.value}`}
          >
            {opt.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Time-range filter: two native <input type="date"> instead of a
// dropdown — the browser supplies the calendar, the locale and the keyboard
// handling, so no date dependency is needed. Each bound constrains the other
// through min/max so the picker can't offer an inverted span; the caller
// clamps a typed value on top of that.
export function DateRangeFacetFilter({
  facet,
  onChange,
}: {
  facet: DataTableDateRangeFacet;
  onChange: (field: string, bound: "from" | "to", value: string) => void;
}): ReactNode {
  const inputClass =
    "h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 max-md:min-h-11";
  return (
    <div className="flex items-center gap-2" data-testid={`facet-daterange-${facet.field}`}>
      <span className="text-sm text-muted-foreground">{facet.label}</span>
      <input
        type="date"
        className={inputClass}
        value={facet.from}
        {...(facet.to !== "" && { max: facet.to })}
        aria-label={`${facet.label} from`}
        data-testid={`facet-daterange-${facet.field}-from`}
        onChange={(e) => onChange(facet.field, "from", e.target.value)}
      />
      <span className="text-sm text-muted-foreground">–</span>
      <input
        type="date"
        className={inputClass}
        value={facet.to}
        {...(facet.from !== "" && { min: facet.from })}
        aria-label={`${facet.label} to`}
        data-testid={`facet-daterange-${facet.field}-to`}
        onChange={(e) => onChange(facet.field, "to", e.target.value)}
      />
    </div>
  );
}
