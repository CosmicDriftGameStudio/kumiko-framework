// Which toolbar actions stand in the page header: the default promotes only primary actions,
// an explicit toolbarActionsPlacement "header" takes every action without confirm.

import { describe, expect, test } from "bun:test";
import type { ToolbarActionButton } from "../render-list-toolbar-action.tsx";
import { splitToolbarActions } from "../render-list-toolbar-model.ts";

const outline: ToolbarActionButton = { id: "load", label: "Load", style: "secondary" } as never;
const confirmed: ToolbarActionButton = {
  id: "drop",
  label: "Drop",
  style: "secondary",
  confirm: "Sure?",
} as never;

const base = {
  toolbarActions: [outline, confirmed],
  pageHeaderSlotAvailable: true,
  pageHeaderCompact: false,
  createInPageHeader: false,
};

describe("splitToolbarActions", () => {
  test("a non-primary action stays in the toolbar by default", () => {
    const split = splitToolbarActions({ ...base, toolbarActionsPlacement: undefined });
    expect(split.promotedToolbarActions).toEqual([]);
    expect(split.toolbarActionsInToolbar).toEqual([outline, confirmed]);
  });

  test("an explicit header placement promotes it, but not an action with confirm", () => {
    const split = splitToolbarActions({ ...base, toolbarActionsPlacement: "header" });
    expect(split.promotedToolbarActions).toEqual([outline]);
    expect(split.toolbarActionsInToolbar).toEqual([confirmed]);
  });
});
