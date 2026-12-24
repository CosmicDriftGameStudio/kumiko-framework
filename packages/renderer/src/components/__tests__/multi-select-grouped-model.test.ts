import { describe, expect, test } from "bun:test";
import {
  groupStateOf,
  groupsOf,
  toggleGroup,
  toggleMember,
  visibleGroups,
} from "../multi-select-grouped-model.ts";

const OPTIONS = [
  { value: "fruit", label: "Fruit" },
  { value: "apple", label: "Apple", parent: "fruit" },
  { value: "pear", label: "Pear", parent: "fruit" },
  { value: "bread", label: "Bread" },
  { value: "lost", label: "Lost", parent: "gone" },
];
const GROUPS = groupsOf(OPTIONS);
const FRUIT = GROUPS[0] as (typeof GROUPS)[number];

describe("grouped multi-select", () => {
  test("options without a known parent are groups", () => {
    expect(GROUPS.map((group) => group.option.value)).toEqual(["fruit", "bread", "lost"]);
    expect(FRUIT.members.map((member) => member.value)).toEqual(["apple", "pear"]);
  });

  test("an option on a third level stands on its own", () => {
    const groups = groupsOf([...OPTIONS, { value: "seed", label: "Seed", parent: "apple" }]);
    expect(groups.map((group) => group.option.value)).toEqual(["fruit", "bread", "lost", "seed"]);
  });

  test("checking a group checks all members, in option order", () => {
    expect(toggleGroup(OPTIONS, ["bread"], FRUIT)).toEqual(["fruit", "apple", "pear", "bread"]);
    expect(toggleGroup(OPTIONS, ["fruit", "apple", "pear", "bread"], FRUIT)).toEqual(["bread"]);
  });

  test("unchecking a member unchecks the group and keeps the others", () => {
    const value = toggleMember(OPTIONS, ["fruit", "apple", "pear"], FRUIT, "apple");
    expect(value).toEqual(["pear"]);
    expect(groupStateOf(FRUIT, new Set(value))).toBe("partial");
  });

  test("a disabled option keeps its state", () => {
    const options = OPTIONS.map((option) =>
      option.value === "pear" ? { ...option, disabled: true } : option,
    );
    const group = groupsOf(options)[0] as (typeof GROUPS)[number];
    expect(toggleGroup(options, [], group)).toEqual(["fruit", "apple"]);
  });

  test("a search opens the groups of matching members", () => {
    const found = visibleGroups(GROUPS, "pea", new Set());
    expect(found).toHaveLength(1);
    expect(found[0]?.expanded).toBe(true);
    expect(found[0]?.members.map((member) => member.value)).toEqual(["pear"]);
  });

  test("a group found by its own name keeps all members", () => {
    const found = visibleGroups(GROUPS, "fru", new Set());
    expect(found[0]?.members).toHaveLength(2);
    expect(found[0]?.expanded).toBe(false);
  });
});
