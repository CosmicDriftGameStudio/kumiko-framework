import { type ComponentType, createContext, type ReactNode, useContext, useState } from "react";
import type { EditFieldViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import type { SelectOptionEntry } from "./availability-options-select.tsx";
import {
  type GroupState,
  groupStateOf,
  groupsOf,
  toggleGroup,
  toggleMember,
  type VisibleGroup,
  visibleGroups,
} from "./multi-select-grouped-model.ts";

export type GroupedSelectionViewProps = {
  readonly id: string;
  readonly groups: readonly VisibleGroup[];
  readonly selected: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly stateOf: (group: VisibleGroup) => GroupState;
  readonly onToggleGroup: (group: VisibleGroup) => void;
  readonly onToggleMember: (group: VisibleGroup, member: string) => void;
  readonly onToggleExpand: (group: string) => void;
};

/** A platform that draws the list itself provides its view here. */
export const GroupedSelectionViewContext = createContext<
  ComponentType<GroupedSelectionViewProps> | undefined
>(undefined);

export type MultiSelectGroupedProps = {
  readonly field: EditFieldViewModel;
  readonly id: string;
  readonly options: readonly SelectOptionEntry[];
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
};

export function MultiSelectGrouped({
  field,
  id,
  options,
  value,
  onChange,
}: MultiSelectGroupedProps): ReactNode {
  const View = useContext(GroupedSelectionViewContext) ?? PrimitivesGroupedView;
  const groups = groupsOf(options);
  const selected = new Set(value);
  const [query, setQuery] = useState("");
  // Partly chosen groups start open, so every choice is visible without a tap.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        groups
          .filter((group) => groupStateOf(group, selected) === "partial")
          .map((group) => group.option.value),
      ),
  );
  const fullGroup = (group: VisibleGroup): VisibleGroup => ({
    ...group,
    // A search narrows the members shown, never the members a group stands for.
    members:
      groups.find((candidate) => candidate.option.value === group.option.value)?.members ??
      group.members,
  });
  return (
    <View
      id={id}
      groups={visibleGroups(groups, query, expanded)}
      selected={selected}
      disabled={field.readOnly}
      query={query}
      onQueryChange={setQuery}
      stateOf={(group) => groupStateOf(fullGroup(group), selected)}
      onToggleGroup={(group) => {
        if (!selected.has(group.option.value)) {
          setExpanded((open) => new Set(open).add(group.option.value));
        }
        onChange(toggleGroup(options, value, fullGroup(group)));
      }}
      onToggleMember={(group, member) => onChange(toggleMember(options, value, group, member))}
      onToggleExpand={(group) =>
        setExpanded((open) => {
          const next = new Set(open);
          if (!next.delete(group)) next.add(group);
          return next;
        })
      }
    />
  );
}

function PrimitivesGroupedView({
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
  const { Card, Grid, Field, Input, Button, Text } = usePrimitives();
  const t = useTranslation();
  const searchLabel = t("kumiko.list.search-placeholder");
  const row = (
    option: SelectOptionEntry,
    state: GroupState,
    onToggle: () => void,
    appendix?: ReactNode,
  ): ReactNode => (
    <Field
      key={option.value}
      id={`${id}-${option.value}`}
      label={option.label}
      layout="inline"
      {...(option.description !== undefined && { description: option.description })}
      {...(appendix !== undefined && { labelAppendix: appendix })}
    >
      <Input
        kind="boolean"
        id={`${id}-${option.value}`}
        name={`${id}-${option.value}`}
        value={state === "checked"}
        indeterminate={state === "partial"}
        onChange={onToggle}
        disabled={disabled || option.disabled === true}
      />
    </Field>
  );
  return (
    <>
      <Field id={`${id}-search`} label={searchLabel} hideLabel>
        <Input
          kind="text"
          id={`${id}-search`}
          name={`${id}-search`}
          value={query}
          onChange={onQueryChange}
        />
      </Field>
      <Card testId={`${id}-grouped`}>
        {groups.length === 0 ? <Text variant="muted">{t("kumiko.combobox.empty")}</Text> : null}
        <Grid list columns={1}>
          {groups.map((group) => (
            <Grid list columns={1} key={group.option.value}>
              {row(
                group.option,
                stateOf(group),
                () => onToggleGroup(group),
                group.members.length === 0 ? undefined : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={group.expanded ? "chevron-down" : "chevron-right"}
                    ariaLabel={t(
                      group.expanded ? "kumiko.list.row.collapse" : "kumiko.list.row.expand",
                      { title: group.option.label },
                    )}
                    onClick={() => onToggleExpand(group.option.value)}
                    testId={`${id}-expand-${group.option.value}`}
                  />
                ),
              )}
              {group.expanded && group.members.length > 0 ? (
                // The nested card is what indents the members.
                <Card testId={`${id}-members-${group.option.value}`}>
                  {group.members.map((member) =>
                    row(member, selected.has(member.value) ? "checked" : "unchecked", () =>
                      onToggleMember(group, member.value),
                    ),
                  )}
                </Card>
              ) : null}
            </Grid>
          ))}
        </Grid>
      </Card>
    </>
  );
}
