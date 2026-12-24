import type { SelectOptionEntry } from "./availability-options-select.tsx";

export type OptionGroup = {
  readonly option: SelectOptionEntry;
  readonly members: readonly SelectOptionEntry[];
};

export type GroupState = "checked" | "partial" | "unchecked";

export type VisibleGroup = OptionGroup & { readonly expanded: boolean };

/** Groups are one level deep; an option without a group to sit in stands on its own, so nothing silently disappears. */
export function groupsOf(options: readonly SelectOptionEntry[]): readonly OptionGroup[] {
  const byValue = new Map(options.map((option) => [option.value, option]));
  const knownParentOf = (option: SelectOptionEntry): SelectOptionEntry | undefined =>
    option.parent === undefined || option.parent === option.value
      ? undefined
      : byValue.get(option.parent);
  const isMember = (option: SelectOptionEntry): boolean => {
    const parent = knownParentOf(option);
    return parent !== undefined && knownParentOf(parent) === undefined;
  };
  return options
    .filter((option) => !isMember(option))
    .map((option) => ({
      option,
      members: options.filter((member) => isMember(member) && member.parent === option.value),
    }));
}

export function groupStateOf(group: OptionGroup, selected: ReadonlySet<string>): GroupState {
  if (selected.has(group.option.value)) return "checked";
  return group.members.some((member) => selected.has(member.value)) ? "partial" : "unchecked";
}

// Values come out in option order; disabled options keep their current state whatever is toggled.
function ordered(
  options: readonly SelectOptionEntry[],
  before: ReadonlySet<string>,
  next: ReadonlySet<string>,
): readonly string[] {
  return options
    .filter((option) => (option.disabled === true ? before : next).has(option.value))
    .map((option) => option.value);
}

/** A checked group unchecks itself and its members; anything else checks all of them. */
export function toggleGroup(
  options: readonly SelectOptionEntry[],
  value: readonly string[],
  group: OptionGroup,
): readonly string[] {
  const before = new Set(value);
  const next = new Set(value);
  const check = !before.has(group.option.value);
  for (const option of [group.option, ...group.members]) {
    if (check) next.add(option.value);
    else next.delete(option.value);
  }
  return ordered(options, before, next);
}

/** Unchecking a member also unchecks its group; the other members stay. */
export function toggleMember(
  options: readonly SelectOptionEntry[],
  value: readonly string[],
  group: OptionGroup,
  member: string,
): readonly string[] {
  const before = new Set(value);
  const next = new Set(value);
  if (before.has(member)) {
    next.delete(member);
    next.delete(group.option.value);
  } else {
    next.add(member);
  }
  return ordered(options, before, next);
}

/** A search keeps matching groups and members and opens every group with a matching member. */
export function visibleGroups(
  groups: readonly OptionGroup[],
  query: string,
  expanded: ReadonlySet<string>,
): readonly VisibleGroup[] {
  const needle = query.trim().toLowerCase();
  const matches = (option: SelectOptionEntry): boolean =>
    option.label.toLowerCase().includes(needle);
  return groups.flatMap((group) => {
    const open = expanded.has(group.option.value);
    if (needle === "") return [{ ...group, expanded: open }];
    const hits = group.members.filter(matches);
    const named = matches(group.option);
    if (!named && hits.length === 0) return [];
    return [
      {
        option: group.option,
        members: named ? group.members : hits,
        expanded: open || hits.length > 0,
      },
    ];
  });
}
