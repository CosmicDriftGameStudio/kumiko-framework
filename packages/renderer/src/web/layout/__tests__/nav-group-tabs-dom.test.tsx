import { describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { reparentAppSchemaNavs } from "../../../app/filter-app-schema-navs.ts";
import { type AppSchema, type FeatureSchema, type NavApi, NavProvider } from "../../../index.ts";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { NavGroupTabs } from "../nav-group-tabs.tsx";

const feature = {
  featureName: "docs",
  entities: {},
  screens: [
    { id: "main", type: "entityList", entity: "x", columns: [] },
    { id: "second", type: "entityList", entity: "x", columns: [] },
    { id: "alone", type: "entityList", entity: "x", columns: [] },
  ],
  navs: [
    { id: "main", label: "Main", screen: "docs:screen:main", order: 1 },
    { id: "second", label: "Second", screen: "docs:screen:second", order: 2 },
    { id: "alone", label: "Alone", screen: "docs:screen:alone", order: 3 },
  ],
} satisfies FeatureSchema;

const app: AppSchema = reparentAppSchemaNavs(
  { features: [feature] },
  new Map([["docs:nav:second", { mergeInto: "docs:nav:main" }]]),
);

// Like the real app: navigate moves the current route.
function Harness({
  screenId,
  navigated,
}: {
  readonly screenId: string;
  readonly navigated: unknown[];
}): ReactNode {
  const [route, setRoute] = useState<NavApi["route"]>({ screenId });
  const nav: NavApi = {
    route,
    navigate: (target) => {
      navigated.push(target);
      if ("screenId" in target) setRoute({ screenId: target.screenId });
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  return (
    <NavProvider value={nav}>
      <NavGroupTabs schema={app} />
    </NavProvider>
  );
}

function renderTabs(screenId: string): { navigated: unknown[] } {
  const navigated: unknown[] = [];
  render(<Harness screenId={screenId} navigated={navigated} />);
  return { navigated };
}

describe("NavGroupTabs", () => {
  test("renders every screen of the group as a tab and marks the open one", () => {
    renderTabs("second");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Main", "Second"]);
    expect(screen.getByRole("tab", { name: "Second" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Main" }).getAttribute("aria-selected")).toBe("false");
  });

  test("clicking a tab navigates to its screen", async () => {
    const { navigated } = renderTabs("main");
    await userEvent.click(screen.getByRole("tab", { name: "Second" }));
    expect(navigated).toEqual([{ screenId: "second" }]);
  });

  test("a screen outside the group shows no tab bar", () => {
    renderTabs("alone");
    expect(screen.queryByRole("tablist")).toBeNull();
  });
});
