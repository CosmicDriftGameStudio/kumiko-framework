import { Fragment, type ReactNode } from "react";
import type { SelectOptionEntry } from "../../components/availability-options-select.tsx";
import type { GroupedSelectionViewProps } from "../../components/multi-select-grouped.tsx";
import type { GroupState } from "../../components/multi-select-grouped-model.ts";
import { useTranslation } from "../../index.ts";
import { DrawnSearch } from "../drawn-icons.ts";
import { cn } from "../lib/cn.ts";
import { Checkbox } from "../ui/checkbox.tsx";
import { Input } from "../ui/input.tsx";
import { RowExpandToggle } from "./data-table/table-chrome.tsx";

function ChoiceRow({
  id,
  option,
  state,
  disabled,
  isMember,
  onToggle,
}: {
  readonly id: string;
  readonly option: SelectOptionEntry;
  readonly state: GroupState;
  readonly disabled: boolean;
  readonly isMember: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  // The heading already says where the option belongs.
  const underHeading = option.group !== undefined;
  const blocked = disabled || option.disabled === true;
  return (
    // The whole row is the label, so a tap anywhere on it chooses.
    <label
      htmlFor={id}
      className={cn(
        "relative flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2 pr-3",
        isMember ? "pl-11" : "pl-4",
        blocked ? "opacity-50" : "cursor-pointer",
      )}
    >
      <Checkbox
        id={id}
        checked={state === "partial" ? "indeterminate" : state === "checked"}
        onCheckedChange={onToggle}
        disabled={blocked}
        aria-label={option.label}
        // Outlined instead of filled: the tick reads as "partly".
        className="data-[state=indeterminate]:border-primary data-[state=indeterminate]:text-primary"
      />
      <span className="min-w-0 text-sm">
        <span className={cn("block truncate", !isMember && !underHeading && "font-medium")}>
          {option.label}
        </span>
        {option.description !== undefined && !underHeading && (
          <span className="block text-[13px] text-muted-foreground">{option.description}</span>
        )}
      </span>
    </label>
  );
}

export function WebGroupedSelection({
  id,
  groups,
  selected,
  disabled,
  query,
  onQueryChange,
  stateOf,
  onToggleGroup,
  onToggleMember,
  onToggleExpand,
}: GroupedSelectionViewProps): ReactNode {
  const t = useTranslation();
  const searchLabel = t("kumiko.list.search-placeholder");
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <DrawnSearch
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id={`${id}-search`}
          type="search"
          value={query}
          placeholder={searchLabel}
          aria-label={searchLabel}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            // Enter would send the form around it.
            if (event.key === "Enter") event.preventDefault();
          }}
          className="pl-9"
        />
      </div>
      <ul className="m-0 list-none divide-y divide-border-row overflow-hidden rounded-[9px] border bg-card p-0">
        {groups.length === 0 ? (
          <li className="px-4 py-3 text-sm text-muted-foreground">{t("kumiko.combobox.empty")}</li>
        ) : null}
        {groups.map((group, index) => {
          const heading = group.option.group;
          const startsHeading =
            heading !== undefined && heading !== groups[index - 1]?.option.group;
          const hasMembers = group.members.length > 0;
          const membersId = `${id}-members-${group.option.value}`;
          return (
            <Fragment key={group.option.value}>
              {startsHeading && (
                <li className="bg-muted/50 px-4 py-2 text-[13px] font-semibold text-muted-foreground">
                  {heading}
                </li>
              )}
              <li>
                <div className="flex items-center pr-2 hover:bg-muted/50">
                  <ChoiceRow
                    id={`${id}-${group.option.value}`}
                    option={group.option}
                    state={stateOf(group)}
                    disabled={disabled}
                    isMember={false}
                    onToggle={() => onToggleGroup(group)}
                  />
                  {hasMembers && (
                    <RowExpandToggle
                      expanded={group.expanded}
                      controlsId={membersId}
                      label={t(
                        group.expanded ? "kumiko.list.row.collapse" : "kumiko.list.row.expand",
                        {
                          title: group.option.label,
                        },
                      )}
                      onToggle={() => onToggleExpand(group.option.value)}
                      testId={`${id}-expand-${group.option.value}`}
                    />
                  )}
                </div>
                {group.expanded && hasMembers && (
                  <ul
                    id={membersId}
                    className="m-0 list-none divide-y divide-border-row border-t border-border-row bg-muted/50 p-0"
                  >
                    {group.members.map((member) => (
                      <li key={member.value}>
                        <ChoiceRow
                          id={`${id}-${member.value}`}
                          option={member}
                          state={selected.has(member.value) ? "checked" : "unchecked"}
                          disabled={disabled}
                          isMember
                          onToggle={() => onToggleMember(group, member.value)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            </Fragment>
          );
        })}
      </ul>
    </div>
  );
}
