import { beforeEach, describe, expect, test } from "bun:test";
import type { FeatureSchema } from "../../../index.ts";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { DefaultAppShell } from "../default-app-shell.tsx";
import { SidebarBrand } from "../sidebar-brand.tsx";

const schemaWith = (count: number) =>
  ({
    featureName: "shop",
    entities: {},
    screens: [],
    navs: Array.from({ length: count }, (_, index) => ({
      id: `entry-${index}`,
      label: `Entry ${index}`,
      screen: `screen-${index}`,
      order: index,
    })),
  }) as FeatureSchema;

const account = <span>Signed in as Ada</span>;

function renderShell(props: { readonly entries?: number; readonly settingsScreenId?: string }) {
  render(
    <DefaultAppShell
      brand={<SidebarBrand name="Workshop" />}
      schema={schemaWith(props.entries ?? 3)}
      sidebarFooter={account}
      {...(props.settingsScreenId !== undefined && { settingsScreenId: props.settingsScreenId })}
    >
      content
    </DefaultAppShell>,
  );
}

describe("shell frame", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  test.each([
    [8, false],
    [9, true],
  ])("with %d menu entries the menu search shows: %p", (entries, shown) => {
    renderShell({ entries });
    expect(screen.queryByPlaceholderText("Search navigation…") !== null).toBe(shown);
  });

  test("without a logo the expanded brand is the name only, the initial is left to the rail", () => {
    renderShell({});
    const tile = document.querySelector('[data-kumiko-layout="sidebar-brand-tile"]');
    expect(tile?.className.split(" ")).toContain("hidden");
    expect(tile?.className).toContain("group-data-[collapsible=icon]:flex");
  });

  test("a settings screen replaces the sidebar footer with one menu entry", () => {
    renderShell({ settingsScreenId: "settings" });
    screen.getByRole("link", { name: "Settings" });
    expect(screen.queryByText("Signed in as Ada")).toBeNull();
  });

  test("without a settings screen the app's footer stays", () => {
    renderShell({});
    screen.getByText("Signed in as Ada");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });
});
