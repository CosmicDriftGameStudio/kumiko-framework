// The default is a shell of viewport height whose main scrolls inside (min-h-0);
// fill={false} is the escape hatch to a page that scrolls as a whole.

import { expect, test } from "bun:test";
import { AppLayout } from "../layout/app-layout.tsx";
import { classesOf } from "./_primitives-helpers.tsx";
import { render, screen } from "./test-utils.tsx";

test.each([
  { fill: undefined, height: "h-screen", otherHeight: "min-h-screen", marker: "true", inner: true },
  { fill: false, height: "min-h-screen", otherHeight: "h-screen", marker: null, inner: false },
])("AppLayout fill=$fill is $height", ({ fill, height, otherHeight, marker, inner }) => {
  const { container } = render(
    <AppLayout fill={fill} className="bg-gradient-test" mainClassName="main-test">
      x
    </AppLayout>,
  );
  const root = container.querySelector('[data-kumiko-layout="app"]');
  expect(root?.getAttribute("data-kumiko-fill")).toBe(marker);
  expect([...(root?.classList ?? [])]).toEqual(
    expect.arrayContaining([height, "flex", "bg-gradient-test"]),
  );
  expect([...(root?.classList ?? [])]).not.toContain(otherHeight);
  const mainClasses = classesOf(screen.getByRole("main"));
  expect(mainClasses).toContain("main-test");
  expect(mainClasses.includes("min-h-0")).toBe(inner);
});
