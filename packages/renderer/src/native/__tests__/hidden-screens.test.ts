import { describe, expect, test } from "bun:test";
import type { NavNode } from "../../headless/index.ts";
import { withoutHiddenScreens } from "../hidden-screens.ts";

function node(id: string, screen: string | undefined, children: NavNode[] = []): NavNode {
  return {
    qualifiedName: `ps:nav:${id}`,
    label: id,
    ...(screen !== undefined && { screen: `ps:screen:${screen}` }),
    order: 0,
    children,
  };
}

const menu = [
  node("monitors", "monitors"),
  node("billing", "billing"),
  node("admin", undefined, [node("plan", "billing"), node("team", "team")]),
  node("hidden-only", undefined, [node("invoices", "billing")]),
];

function labels(nodes: readonly NavNode[]): string[] {
  return nodes.map((entry) => `${entry.label}[${labels(entry.children).join(",")}]`);
}

describe("withoutHiddenScreens", () => {
  test("drops the entries of the hidden screens and groups left empty", () => {
    expect(labels(withoutHiddenScreens(menu, ["ps:screen:billing"]))).toEqual([
      "monitors[]",
      "admin[team[]]",
    ]);
  });

  test("keeps everything without a list", () => {
    expect(withoutHiddenScreens(menu, undefined)).toBe(menu);
    expect(withoutHiddenScreens(menu, [])).toBe(menu);
  });
});
