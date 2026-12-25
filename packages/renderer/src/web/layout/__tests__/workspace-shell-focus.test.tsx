import { beforeEach, describe, expect, test } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
import { type FeatureSchema, NavProvider } from "../../../index.ts";
import { createStubNav } from "../../../testing.ts";
import { fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { useShellFocusMode } from "../shell-focus.tsx";
import { SidebarBrand } from "../sidebar-brand.tsx";
import { WorkspaceShell } from "../workspace-shell.tsx";

const schema = {
  featureName: "inbox",
  entities: {},
  screens: [
    { id: "inbox", type: "entityList", entity: "x", columns: [] },
    { id: "units", type: "entityList", entity: "x", columns: [] },
  ],
  navs: [
    { id: "inbox", label: "Posteingang", screen: "inbox", icon: "list", order: 10 },
    { id: "stock", label: "Bestand", icon: "building", order: 20 },
    { id: "units", label: "Einheiten", screen: "units", parent: "stock", order: 10 },
  ],
} as FeatureSchema;

function FocusedScreen(): ReactNode {
  useShellFocusMode();
  return null;
}

function Harness({ focused }: { readonly focused: boolean }): ReactNode {
  return (
    <WorkspaceShell
      brand={<span>Brand</span>}
      schema={schema}
      topbarActions={<button type="button">Global action</button>}
      sidebarFooter={<span>Footer row</span>}
    >
      {focused && <FocusedScreen />}
    </WorkspaceShell>
  );
}

type ShellProps = Partial<ComponentProps<typeof WorkspaceShell>>;

function focusedShell(props: ShellProps) {
  return (
    <WorkspaceShell brand={<span>Brand</span>} schema={schema} {...props}>
      <FocusedScreen />
    </WorkspaceShell>
  );
}

function renderOnScreen(screenId: string, props: ShellProps): void {
  const nav = createStubNav({ route: { screenId } });
  render(<NavProvider value={nav}>{focusedShell(props)}</NavProvider>);
}

const focusRail = () => document.querySelector('[data-kumiko-layout="focus-rail"]');
const railTiles = () => [...document.querySelectorAll('[data-kumiko-layout="focus-rail"] nav > *')];
const tileAttributes = (name: string) => railTiles().map((tile) => tile.getAttribute(name));
const moreActive = () => screen.getByRole("button", { name: "More" }).getAttribute("data-active");

describe("WorkspaceShell focus mode", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("kumiko.sidebar.open", "false");
  });

  test("without a focused screen the full navigation and footer are shown", () => {
    window.localStorage.clear();
    render(<Harness focused={false} />);
    expect(focusRail()).toBeNull();
    expect(document.querySelector('[data-kumiko-layout="nav-tree"]')).not.toBeNull();
    screen.getByText("Footer row");
    screen.getByText("Global action");
  });

  test("a focused screen shows the icon rail without labels, header actions and footer stay", () => {
    render(<Harness focused />);
    const rail = focusRail();
    expect(rail).not.toBeNull();
    expect(railTiles().length).toBe(2);
    expect(document.querySelector('[data-kumiko-layout="nav-tree"]')).toBeNull();
    expect(rail?.querySelector('[data-kumiko-layout="focus-rail-footer"]')?.textContent).toBe(
      "Footer row",
    );
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    screen.getByText("Global action");
    expect(screen.queryByText("Posteingang")).toBeNull();
    expect(document.querySelector('[data-kumiko-layout="sidebar-footer"]')).toBeNull();
    expect(screen.getByRole("banner").querySelector('button[data-sidebar="trigger"]')).toBeNull();
  });

  test("focusRailNavQns keeps the listed tiles, More holds the rest and opens the sidebar", () => {
    render(focusedShell({ focusRailNavQns: ["inbox:nav:inbox"] }));
    expect(railTiles().length).toBe(1);
    screen.getByRole("link", { name: "Posteingang" });
    expect(screen.queryByRole("button", { name: "Bestand" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(focusRail()).toBeNull();
    expect(document.querySelector('[data-kumiko-layout="nav-tree"]')).not.toBeNull();
  });

  test("focusRailNavQns finds grouped entries in list order, only the nested tile is active", () => {
    renderOnScreen("units", { focusRailNavQns: ["inbox:nav:stock", "inbox:nav:units"] });
    expect(tileAttributes("aria-label")).toEqual(["Bestand", "Einheiten"]);
    expect(tileAttributes("data-active")).toEqual(["false", "true"]);
    screen.getByRole("button", { name: "More" });
  });

  test("More stays plain when a shown nested tile holds an unlisted group's active screen", () => {
    renderOnScreen("units", { focusRailNavQns: ["inbox:nav:units"] });
    expect(tileAttributes("data-active")[0]).toBe("true");
    expect(moreActive()).toBe("false");
  });

  test("focusRailNavQns skips unknown entries and renders a duplicated entry once", () => {
    render(
      focusedShell({
        focusRailNavQns: ["inbox:nav:units", "inbox:nav:units", "does:not:exist"],
      }),
    );
    expect(tileAttributes("aria-label")).toEqual(["Einheiten"]);
  });

  test("More is active when an unlisted group's active screen is outside every shown tile", () => {
    const twoUnitsSchema = {
      ...schema,
      screens: [...schema.screens, { id: "depots", type: "entityList", entity: "x", columns: [] }],
      navs: [
        ...(schema.navs ?? []),
        { id: "depots", label: "Depots", screen: "depots", parent: "stock", order: 20 },
      ],
    } as FeatureSchema;
    renderOnScreen("depots", { schema: twoUnitsSchema, focusRailNavQns: ["inbox:nav:units"] });
    expect(tileAttributes("data-active")[0]).toBe("false");
    expect(moreActive()).toBe("true");
  });

  test("rail and brand tiles: 40px md tiles, muted icons, 32px md brand tile", () => {
    render(focusedShell({ brand: <SidebarBrand name="Vermieter" /> }));
    const tile = railTiles()[0];
    expect(tile?.className).toContain("size-10");
    expect(tile?.className).toContain("rounded-md");
    expect(tile?.className).toContain("text-sidebar-muted");
    const brandTile = screen.getByText("V");
    expect(brandTile.parentElement?.className).toContain(
      "group-data-[focus-rail]/focus-rail:size-8",
    );
    expect(brandTile.parentElement?.className).toContain(
      "group-data-[focus-rail]/focus-rail:rounded-md",
    );
  });
});
