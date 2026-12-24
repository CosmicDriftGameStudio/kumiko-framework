import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { fireEvent, screen } from "../../web/__tests__/test-utils.tsx";
import type { NativeSystemControls } from "../system-controls.ts";
import {
  absent,
  found,
  listPanel,
  openDashboard,
  type Panel,
  paragraph,
  textOf,
  textPanel,
} from "./_dashboard-stage.tsx";
import { onPlatform, StandInMenu, StandInSwipeRow, setPlatform } from "./native-test-utils.tsx";

const { COLORS } = await import("../palette.ts");

onPlatform("ios");

const LOOKS = [
  ["the brand look", "ios", true],
  ["Android", "android", false],
] as const;

describe("a to-do row", () => {
  const ROW = "dashboard-panel-todo-row-0";
  const unlinked = listPanel("todo", [
    { field: "urgency", display: "badge", badgeToneField: "urgencyTone" },
    { field: "matter", cardTitle: true },
    { field: "note" },
    { field: "due" },
    { field: "show", display: "button", linkScreenField: "showScreen" },
    { field: "done", display: "button", variant: "primary", linkScreenField: "doneScreen" },
  ]);
  const linked = { ...unlinked, rowLink: { screenField: "openScreen" } };
  const todo = {
    urgency: "Urgent",
    urgencyTone: "bad",
    matter: "Leaking roof",
    note: "Unit 4",
    due: "2020-03-04T10:00:00.000Z",
    show: "Show",
    showScreen: "ops:screen:case",
    done: "Done",
    doneScreen: "ops:screen:done",
    openScreen: "ops:screen:open",
  };
  const both = { SwipeRow: StandInSwipeRow, Menu: MenuAround };

  async function showTodo(panel: Panel, controls: NativeSystemControls = {}, brandLook = false) {
    const theme = { ...COLORS, brandLook };
    const answers = { todo: { rows: [todo] } };
    const page = openDashboard([panel], { answers, providers: { controls, theme } });
    return { ...page, row: await found(ROW) };
  }

  test("a tap opens the row link, the resolving action is the first swipe", async () => {
    const { row, openedScreens } = await showTodo(linked, both);
    expect(row.textContent).toContain("Leaking roof");
    expect(row.textContent).toContain("Urgent");
    absent(`${ROW}-action-show`);
    expect(screen.getAllByTestId(/^menu-/).map((entry) => entry.textContent)).toEqual(
      expect.arrayContaining(["Done", "Show"]),
    );
    fireEvent.click(row);
    expect(openedScreens()).toEqual([{ screenId: "open" }]);
    const swipes = screen.getAllByTestId(/^swipe-/);
    expect(swipes).toHaveLength(2);
    for (const swipe of swipes) fireEvent.click(swipe);
    const opened = ["open", "done", "case"].map((screenId) => ({ screenId }));
    expect(openedScreens()).toEqual(opened);
  });

  test("without a row link it is no button, its spoken text holds the time", async () => {
    const { row, openedScreens } = await showTodo(unlinked, both);
    expect(row.getAttribute("role")).not.toBe("button");
    expect(row.getAttribute("aria-label")).toMatch(/^Leaking roof, \d+\/\d+\/\d+, Unit 4, Urgent$/);
    fireEvent.click(row);
    expect(openedScreens()).toStrictEqual([]);
    // react-native-web cuts one line with white-space: nowrap; a title of two lines is clamped.
    expect(screen.getByText("Leaking roof").className).not.toMatch(/whiteSpace/);
  });

  test("without swipe rows and menus the actions stand as buttons in the cell", async () => {
    const { openedScreens } = await showTodo(linked);
    fireEvent.click(screen.getByTestId(`${ROW}-action-show`));
    fireEvent.click(screen.getByTestId(`${ROW}-action-done`));
    expect(openedScreens()).toEqual([{ screenId: "case" }, { screenId: "done" }]);
  });

  test("with a menu but no swipe rows the buttons stand next to the menu's body", async () => {
    const { openedScreens } = await showTodo(linked, { Menu: MenuAround });
    const show = screen.getByTestId(`${ROW}-action-show`);
    expect(screen.getByTestId("menu-body").contains(show)).toBe(false);
    expect(textOf("menu-body")).toContain("Leaking roof");
    fireEvent.click(show);
    expect(openedScreens()).toEqual([{ screenId: "case" }]);
  });

  test.each(LOOKS)("%s keeps the card with its buttons", async (_name, os, brandLook) => {
    setPlatform(os);
    await showTodo(unlinked, both, brandLook);
    screen.getByTestId(`${ROW}-action-show`);
    expect(screen.queryAllByTestId(/^swipe-/)).toHaveLength(0);
  });
});

/** The stand-in menu in a box, so a test can tell what the menu wraps. */
function MenuAround(props: Parameters<typeof StandInMenu>[0]): ReactNode {
  return (
    <div data-testid="menu-body">
      <StandInMenu {...props} />
    </div>
  );
}

// A chrome without the Modal's exit animation, so a closed sheet is gone at once.
function PlainSheet(props: { readonly visible: boolean; readonly children: ReactNode }): ReactNode {
  return props.visible ? <div data-testid="plan-sheet">{props.children}</div> : null;
}

describe("a text panel", () => {
  const long = [paragraph("Three things are due."), paragraph("The long version.")];

  test("with a sentence and more is the plan card, the long version in a sheet", async () => {
    const { navigations } = openDashboard([textPanel("plan", ...long)]);
    const card = await found("dashboard-panel-plan");
    expect(textOf("dashboard-plan-top")).toBe("plan");
    expect(textOf("dashboard-plan-sentence")).toBe("Three things are due.");
    absent("dashboard-panel-plan-sheet");
    fireEvent.click(card);
    await found("dashboard-panel-plan-sheet");
    expect(textOf("dashboard-panel-plan-sheet")).toContain("The long version.");
    expect(navigations).toEqual([]);
  });

  test("a link in the plan sheet closes the sheet before it navigates", async () => {
    const link = { kind: "link", text: "Open the case", screen: "ops:screen:case" } as const;
    const { openedScreens } = openDashboard([textPanel("plan", ...long, link)], {
      providers: { sheetChrome: PlainSheet },
    });
    fireEvent.click(await found("dashboard-panel-plan"));
    fireEvent.click(await found("dashboard-text-link-case"));
    expect(openedScreens()).toEqual([{ screenId: "case" }]);
    absent("plan-sheet");
  });

  test.each([
    ["one paragraph on iOS", "ios", long.slice(0, 1)],
    ["Android", "android", long],
  ] as const)("%s stays a plain card", async (_name, os, blocks) => {
    setPlatform(os);
    openDashboard([textPanel("plan", ...blocks)]);
    await found("dashboard-panel-plan");
    expect(screen.queryByTestId("dashboard-plan-top")).toBeNull();
  });
});
