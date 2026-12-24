import { type ComponentType, createContext, type ReactNode, useContext, useState } from "react";
import type { EditFieldViewModel } from "../headless/index.ts";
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

/** Each platform's form provides the view that draws the list. */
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
  const View = useContext(GroupedSelectionViewContext);
  if (View === undefined) throw new Error("a grouped multi-select needs a form around it");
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
