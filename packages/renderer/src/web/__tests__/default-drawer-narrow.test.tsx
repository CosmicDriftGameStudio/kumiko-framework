import { expect, test } from "bun:test";
import { DefaultDrawer } from "../primitives/drawer.tsx";
import { atViewportWidth, render, screen } from "./test-utils.tsx";

const bottomSheet = "max-h-[90vh]";

test.each([
  ["opens full screen on a phone, not as a bottom sheet", 390, ["inset-0"], ["bottom-0"]],
  [
    "stays a right side panel on the page background on a wide screen",
    1280,
    ["right-0", "max(600px,37.5vw)", "bg-background"],
    [],
  ],
])("DefaultDrawer %s", (_name, width, present, absent) => {
  atViewportWidth(width, () => {
    render(
      <DefaultDrawer open onOpenChange={() => {}} title="Reply" testId="demo-drawer">
        <p>body</p>
      </DefaultDrawer>,
    );
    const classes = screen.getByTestId("demo-drawer").className;
    expect(present.filter((part) => !classes.includes(part))).toEqual([]);
    expect([bottomSheet, ...absent].filter((part) => classes.includes(part))).toEqual([]);
  });
});
