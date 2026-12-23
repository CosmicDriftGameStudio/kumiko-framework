import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { render as _render, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import type { WorkspaceSchema } from "../../index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  KumikoScreen,
  LocaleProvider,
  NavProvider,
  PrimitivesProvider,
} from "../../index.ts";
import { useBrowserNavApi } from "../app/nav.tsx";
import {
  filterByAccess,
  firstNavScreenId,
  resolveDefaultId,
  WorkspaceShell,
} from "../layout/workspace-shell.tsx";
import { WorkspaceSwitcher } from "../layout/workspace-switcher.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { createMockDispatcher, renderWithSidebar, screen } from "./test-utils.tsx";

// The switcher is a dropdown: the trigger shows only the active label, the list exists once open.
function activeWorkspaceLabel(): string | null {
  return screen.getByTestId("workspace-switcher-trigger").textContent;
}

async function openSwitcher() {
  const user = userEvent.setup();
  await user.click(screen.getByTestId("workspace-switcher-trigger"));
  return user;
}

// The test file shares window.history; reset so URL-driven workspace state does not leak.
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

// Real `useBrowserNavApi`: the shell reads the workspace from the route, a stub would freeze tabs.
function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: true });
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={defaultPrimitives}>
        <NavProvider value={nav}>{children}</NavProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

type ShellProps = Omit<ComponentProps<typeof WorkspaceShell>, "brand" | "children">;

const adminUser = { id: "u1", roles: ["admin"] };
const userWithoutRoles = { id: "u1", roles: [] };

function renderShell(props: ShellProps, content: ReactNode = <div>content</div>): void {
  _render(
    <WorkspaceShell brand={<div>Brand</div>} {...props}>
      {content}
    </WorkspaceShell>,
    { wrapper: Wrapper },
  );
}

function ws(
  id: string,
  options: {
    label?: string;
    order?: number;
    roles?: readonly string[];
    openToAll?: boolean;
    isDefault?: boolean;
    navMembers?: readonly string[];
  } = {},
): WorkspaceSchema {
  const access = options.openToAll
    ? ({ openToAll: { reason: "test handler callable by any signed-in test user" } } as const)
    : options.roles !== undefined
      ? ({ roles: options.roles } as const)
      : undefined;
  return {
    definition: {
      id,
      label: options.label ?? id,
      ...(options.order !== undefined && { order: options.order }),
      ...(access !== undefined && { access }),
      ...(options.isDefault === true && { default: true }),
    },
    navMembers: options.navMembers ?? [],
  };
}

const open = (id: string, label?: string) => ws(id, { label, openToAll: true });

/** The only workspace of an app: open to all and the default. */
const soloWorkspace = (navMembers: readonly string[]) =>
  ws("admin", { label: "Admin", openToAll: true, isDefault: true, navMembers });

describe("filterByAccess", () => {
  const ordered = (id: string, order: number) => ws(id, { openToAll: true, order });

  test.each<[string, WorkspaceSchema[], string[], string[]]>([
    ["openToAll is shown to everyone", [open("a")], [], ["a"]],
    ["undefined access is shown (engine convention)", [ws("a")], [], ["a"]],
    ["role-gated: shown with a matching role", [ws("a", { roles: ["admin"] })], ["admin"], ["a"]],
    ["role-gated: hidden without one", [ws("a", { roles: ["admin"] })], ["driver"], []],
    [
      "any matching role is enough (OR semantics)",
      [ws("a", { roles: ["dispatcher", "admin"] })],
      ["dispatcher"],
      ["a"],
    ],
    [
      "sorts by order, a workspace without order last",
      [ordered("c", 3), ordered("a", 1), ordered("b", 2), open("d")],
      [],
      ["a", "b", "c", "d"],
    ],
  ])("%s", (_name, list, roles, expected) => {
    expect(filterByAccess(list, roles).map((w) => w.definition.id)).toEqual(expected);
  });
});

describe("resolveDefaultId", () => {
  const visible = [
    open("admin"),
    ws("dispatch", { openToAll: true, isDefault: true }),
    open("driver"),
  ];

  test.each<[string, WorkspaceSchema[], string | undefined, string | undefined]>([
    ["preferred id wins when accessible", visible, "driver", "driver"],
    ["preferred id ignored when not visible", visible, "ghost", "dispatch"],
    ["default-flagged workspace without preference", visible, undefined, "dispatch"],
    ["first visible when none is flagged default", [open("a"), open("b")], undefined, "a"],
    ["undefined when no workspaces are visible", [], undefined, undefined],
  ])("%s", (_name, list, preferred, expected) => {
    expect(resolveDefaultId(list, preferred)).toBe(expected);
  });
});

describe("firstNavScreenId", () => {
  type Nav = { readonly id: string; readonly screen?: string };

  function appWithNavs(navs: readonly Nav[]) {
    return {
      features: [
        {
          featureName: "demo",
          entities: {},
          screens: [],
          navs: navs.map((n) => ({ id: n.id, label: n.id, ...(n.screen && { screen: n.screen }) })),
        },
      ],
    };
  }

  // A nav without screen is a section header.
  test.each<[string, Nav[], string[] | undefined, string]>([
    [
      "uses nav.screen, NOT nav.id (the production bug)",
      [{ id: "components", screen: "demo:screen:component-list" }],
      ["demo:nav:components"],
      "component-list",
    ],
    [
      "skips section headers to the next member",
      [{ id: "settings" }, { id: "settings-branding", screen: "demo:screen:branding-settings" }],
      ["demo:nav:settings", "demo:nav:settings-branding"],
      "branding-settings",
    ],
    [
      "returns '' when all members are section headers (caller MUST guard)",
      [{ id: "settings" }, { id: "more-headers" }],
      ["demo:nav:settings", "demo:nav:more-headers"],
      "",
    ],
    [
      "returns '' for an unknown nav-QN (workspace.nav drifted from registered navs)",
      [{ id: "real", screen: "demo:screen:real" }],
      ["demo:nav:ghost"],
      "",
    ],
    ["returns '' for undefined navMembers", [], undefined, ""],
    ["returns '' for an empty navMembers array", [], [], ""],
  ])("%s", (_name, navs, members, expected) => {
    expect(firstNavScreenId(appWithNavs(navs), members)).toBe(expected);
  });
});

describe("WorkspaceSwitcher", () => {
  const two = [open("admin", "Admin"), open("driver", "Driver")];

  test("renders nothing for a single workspace (no choice = no UI)", () => {
    const { container } = renderWithSidebar(
      <WorkspaceSwitcher workspaces={[open("only")]} activeId="only" onSelect={() => {}} />,
    );
    expect(container.querySelector('[data-testid="workspace-switcher-trigger"]')).toBeNull();
  });

  test("trigger shows the active workspace, dropdown lists all with aria-checked", async () => {
    renderWithSidebar(<WorkspaceSwitcher workspaces={two} activeId="admin" onSelect={() => {}} />);
    expect(activeWorkspaceLabel()).toBe("Admin");
    await openSwitcher();
    expect(screen.getByTestId("workspace-tab-admin").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("workspace-tab-driver").getAttribute("aria-checked")).toBe("false");
  });

  test("clicking a dropdown entry calls onSelect with that workspace id", async () => {
    const onSelect = mock();
    renderWithSidebar(<WorkspaceSwitcher workspaces={two} activeId="admin" onSelect={onSelect} />);
    const user = await openSwitcher();
    await user.click(screen.getByTestId("workspace-tab-driver"));
    expect(onSelect).toHaveBeenCalledWith("driver");
  });
});

// The resolver uses nav.screen, not nav.id, so the navs need a `screen`.
const bmcNavs = [
  { id: "system", label: "System", screen: "bmc:screen:system" },
  { id: "orders", label: "Orders", screen: "bmc:screen:orders" },
  { id: "tours", label: "Tours", screen: "bmc:screen:tours" },
];

describe("WorkspaceShell", () => {
  const schema = {
    featureName: "bmc",
    entities: {},
    screens: [],
    navs: bmcNavs,
    workspaces: [
      ws("admin", {
        label: "Admin",
        roles: ["admin"],
        order: 1,
        isDefault: true,
        navMembers: ["bmc:nav:system", "bmc:nav:orders"],
      }),
      ws("driver", {
        label: "Driver",
        roles: ["driver"],
        order: 2,
        navMembers: ["bmc:nav:tours"],
      }),
      ws("dispatch", {
        label: "Cockpit",
        roles: ["dispatcher", "admin"],
        order: 3,
        navMembers: ["bmc:nav:orders", "bmc:nav:tours"],
      }),
    ],
  } as const;

  // getAll: the shadcn sidebar renders desktop and mobile sheet, so entries can appear twice.
  function expectNavs(present: string[], absent: string[]): void {
    for (const label of present) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    for (const label of absent) expect(screen.queryAllByText(label).length).toBe(0);
  }

  test("an admin sees admin + dispatch in the switcher (driver hidden)", async () => {
    renderShell({ schema, user: adminUser });
    await openSwitcher();
    screen.getByTestId("workspace-tab-admin");
    screen.getByTestId("workspace-tab-dispatch");
    expect(screen.queryByTestId("workspace-tab-driver")).toBeNull();
  });

  test("default workspace (admin) is active on first render for an admin", () => {
    renderShell({ schema, user: adminUser });
    expect(activeWorkspaceLabel()).toBe("Admin");
  });

  test("only the active workspace's nav members appear in the sidebar", () => {
    renderShell({ schema, user: adminUser });
    expectNavs(["System", "Orders"], ["Tours"]);
  });

  test("clicking the dispatch tab swaps the visible nav set", async () => {
    renderShell({ schema, user: adminUser });
    const user = await openSwitcher();
    await user.click(screen.getByTestId("workspace-tab-dispatch"));
    expectNavs(["Orders", "Tours"], ["System"]);
  });

  test("a driver lands on the driver workspace (their only one)", () => {
    renderShell({ schema, user: { id: "u2", roles: ["driver"] } });
    expect(screen.queryByTestId("workspace-tab-driver")).toBeNull();
    expectNavs(["Tours"], ["System", "Orders"]);
  });

  test("schema without workspaces falls back to plain rendering (all navs visible)", () => {
    renderShell({ schema: { ...schema, workspaces: undefined }, user: adminUser });
    screen.getByText("System");
    screen.getByText("Orders");
    screen.getByText("Tours");
    expect(document.querySelector('[data-kumiko-layout="workspace-switcher"]')).toBeNull();
  });

  test("initialWorkspaceId picks a non-default workspace at mount", () => {
    renderShell({ schema, user: adminUser, initialWorkspaceId: "dispatch" });
    expect(activeWorkspaceLabel()).toBe("Cockpit");
  });

  // Security regression: an empty allow-set must not mean "no filter" and leak admin navs.
  test("user with no accessible workspace sees an empty sidebar (not all navs)", () => {
    renderShell({ schema, user: { id: "u3", roles: ["nobody"] } });
    expect(screen.queryByText("System")).toBeNull();
    expect(screen.queryByText("Orders")).toBeNull();
    expect(screen.queryByText("Tours")).toBeNull();
  });

  const hasClass = (selector: string, name: string) =>
    document.querySelector(selector)?.classList.contains(name);
  const ROOT = '[data-slot="sidebar-wrapper"]';
  const INSET = '[data-slot="sidebar-inset"]';

  test("fill defaults to true: applies h-svh on root and min-h-0 on inset/main", () => {
    renderShell({ schema, user: adminUser });
    expect(hasClass(ROOT, "h-svh")).toBe(true);
    expect(hasClass(INSET, "min-h-0")).toBe(true);
    const innerMain = screen.getByRole("main");
    expect(innerMain.classList.contains("min-h-0")).toBe(true);
    expect(innerMain.classList.contains("flex-1")).toBe(true);
    expect(innerMain.classList.contains("overflow-auto")).toBe(true);
  });

  test("renders exactly one main landmark holding the content, with the header outside it", () => {
    renderShell({ schema, user: adminUser }, <div data-testid="screen-content">content</div>);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    const main = screen.getByRole("main");
    expect(main.contains(screen.getByTestId("screen-content"))).toBe(true);
    const header = document.querySelector("header");
    expect(header).toBeTruthy();
    expect(main.contains(header)).toBe(false);
  });

  // fill={false} is the escape hatch back to page scroll, so no viewport-lock classes.
  test("fill={false} does not apply h-svh or min-h-0", () => {
    renderShell({ schema, user: adminUser, fill: false });
    expect(hasClass(ROOT, "h-svh")).toBe(false);
    expect(hasClass(INSET, "min-h-0")).toBe(false);
  });
});

describe("WorkspaceShell — nav hierarchy after filter", () => {
  test("a nested child whose parent is filtered out surfaces as a top-level entry", () => {
    const schema = {
      featureName: "shop",
      entities: {},
      screens: [],
      navs: [
        { id: "catalog", label: "Catalog" },
        {
          id: "catalog-products",
          label: "Products",
          parent: "catalog",
          target: { featureId: "shop", action: "products" },
        },
      ],
      workspaces: [ws("ops", { openToAll: true, navMembers: ["shop:nav:catalog-products"] })],
    } as const;
    renderShell({ schema, user: { id: "u", roles: [] } });
    screen.getByText("Products");
    expect(screen.queryByText("Catalog")).toBeNull();
  });
});

describe("WorkspaceShell — URL sync (path-based)", () => {
  const schema = {
    featureName: "bmc",
    entities: {},
    screens: [],
    navs: bmcNavs,
    workspaces: [
      ws("admin", {
        roles: ["admin"],
        order: 1,
        isDefault: true,
        navMembers: ["bmc:nav:system", "bmc:nav:orders"],
      }),
      ws("dispatch", {
        roles: ["admin"],
        order: 2,
        navMembers: ["bmc:nav:orders", "bmc:nav:tours"],
      }),
    ],
  } as const;

  function renderAt(path: string): void {
    window.history.replaceState(null, "", path);
    renderShell({ schema, user: adminUser });
  }

  test.each<[string, string, string]>([
    ["/<workspace>/<screen> wins over the engine default", "/dispatch/orders", "dispatch"],
    ["/<unknown-workspace> falls through to the default", "/ghost/whatever", "admin"],
  ])("URL %s at mount", (_name, path, label) => {
    renderAt(path);
    expect(activeWorkspaceLabel()).toBe(label);
  });

  test("clicking a tab pushes /<workspace>/<screen> to the URL", async () => {
    renderAt("/");
    const user = await openSwitcher();
    await user.click(screen.getByTestId("workspace-tab-dispatch"));
    expect(window.location.pathname).toBe("/dispatch/orders");
  });

  // Without the /<workspace>/ prefix nav links are flat, and the parser misreads them.
  // pushState for this fill would trap the user in a back-loop, hence history.length.
  test("mounting on / writes the default workspace into the URL without a history entry", () => {
    const before = window.history.length;
    renderAt("/");
    expect(window.history.length).toBe(before);
    expect(window.location.pathname).toBe("/admin/system");
  });

  test("URL /<workspace> with no screen fills in the default screen", () => {
    renderAt("/admin");
    expect(window.location.pathname).toBe("/admin/system");
  });

  test("popstate (back/forward) updates the active tab", () => {
    renderAt("/admin/system");
    expect(activeWorkspaceLabel()).toBe("admin");
    // pushState alone does not fire popstate.
    act(() => {
      window.history.pushState(null, "", "/dispatch/orders");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(activeWorkspaceLabel()).toBe("dispatch");
  });
});

describe("WorkspaceShell — AppSchema (multi-feature)", () => {
  const feature = (featureName: string, id: string, label: string) => ({
    featureName,
    entities: {},
    screens: [],
    navs: [{ id, label, target: { featureId: featureName, action: id } }],
  });
  const features = [
    feature("orders", "list", "Order List"),
    feature("fleet", "vehicles", "Vehicles"),
  ];
  const demo = {
    featureName: "demo",
    entities: {},
    screens: [],
    navs: [{ id: "list", label: "List" }],
    workspaces: [soloWorkspace(["demo:nav:list"])],
  } as const;

  test("admin workspace shows navs from two features in one sidebar", () => {
    const app = {
      features,
      workspaces: [soloWorkspace(["orders:nav:list", "fleet:nav:vehicles"])],
    };
    renderShell({ schema: app, user: adminUser });
    // Each nav is qualified with its own featureName, else fleet:nav:vehicles never matches.
    screen.getByText("Order List");
    screen.getByText("Vehicles");
  });

  test("Workspace filter respects membership across features", () => {
    const app = {
      features,
      workspaces: [
        soloWorkspace(["orders:nav:list"]),
        ws("dispatch", { label: "Dispatch", openToAll: true, navMembers: ["fleet:nav:vehicles"] }),
      ],
    };
    renderShell({ schema: app, user: adminUser });
    screen.getByText("Order List");
    expect(screen.queryByText("Vehicles")).toBeNull();
  });

  test("sidebarFooter slot renders at the bottom of the sidebar", () => {
    const sidebarFooter = <div data-testid="sidebar-footer">v1.2.3</div>;
    renderShell({ schema: demo, user: userWithoutRoles, sidebarFooter });
    const footers = screen.getAllByTestId("sidebar-footer");
    expect(footers.length).toBeGreaterThan(0);
    expect(footers[0]?.textContent).toBe("v1.2.3");
    const container = footers[0]?.closest("[data-kumiko-layout='sidebar-footer']");
    expect(container?.className).toContain("border-t");
  });

  test("without sidebarFooter prop, the sidebar renders without a footer slot (default)", () => {
    renderShell({ schema: demo, user: userWithoutRoles });
    expect(screen.queryByTestId("sidebar-footer")).toBeNull();
  });
});

describe("WorkspaceShell — single nav", () => {
  const target = { featureId: "demo", action: "list" };
  const demo = (nav: { id: string; label: string; target?: typeof target }) => ({
    featureName: "demo",
    entities: {},
    screens: [],
    navs: [nav],
    workspaces: [soloWorkspace(["demo:nav:list"])],
  });

  // Also the backwards-compatibility case: toAppSchema promotes FeatureSchema.workspaces.
  test("single-feature workspaces are promoted to the app level and render the NavTree", () => {
    renderShell({ schema: demo({ id: "list", label: "List", target }), user: userWithoutRoles });
    screen.getByText("List");
  });

  test("active target in the URL renders EditorPanel instead of the screen children", () => {
    // A complete workspace+screen path, else the default fill drops the searchParams.
    window.history.replaceState(null, "", "/admin/x?t=demo:edit&a_id=1");
    renderShell({ schema: demo({ id: "list", label: "List" }), user: userWithoutRoles });
    // No resolver for demo:edit, so this is the EditorPanel fallback.
    screen.getByRole("heading", { name: "Editor" });
    expect(screen.queryByText("content")).toBeNull();
  });

  test("navBadges pass through to NavTree leaf items", () => {
    const schema = {
      featureName: "bmc",
      entities: {},
      screens: [],
      navs: bmcNavs.slice(0, 2),
      workspaces: [
        ws("admin", {
          label: "Admin",
          roles: ["admin"],
          order: 1,
          isDefault: true,
          navMembers: ["bmc:nav:system", "bmc:nav:orders"],
        }),
      ],
    };
    const navBadges = new Map([["orders", <span>3</span>]]);
    renderShell({ schema, user: adminUser, navBadges });
    const hasBadge = (el: HTMLElement) => el.closest("li")?.textContent?.includes("3");
    expect(screen.getAllByText("Orders").some(hasBadge)).toBe(true);
    expect(screen.getAllByText("System").every((el) => !hasBadge(el))).toBe(true);
  });
});

// The shell passes user.roles on, so KumikoScreen can gate screens at render time.
describe("WorkspaceShell wires user.roles into children for screen-level access", () => {
  const restrictedScreen: EntityListScreenDefinition = {
    id: "restricted",
    type: "entityList",
    entity: "x",
    columns: [],
    access: { roles: ["admin"] },
  };
  const schema = {
    featureName: "bmc",
    entities: {},
    screens: [restrictedScreen],
    navs: [],
    workspaces: [],
  } as const;

  function renderRestricted(user?: ShellProps["user"]): void {
    _render(
      <DispatcherProvider dispatcher={createMockDispatcher()}>
        <WorkspaceShell brand={<div>Brand</div>} schema={schema} {...(user && { user })}>
          <KumikoScreen schema={schema} qn="bmc:screen:restricted" />
        </WorkspaceShell>
      </DispatcherProvider>,
      { wrapper: Wrapper },
    );
  }

  test("no user prop → role-gated screen child shows access-denied", () => {
    renderRestricted();
    screen.getByTestId("kumiko-screen-access-denied");
  });

  test("user prop with matching role → role-gated screen child renders", () => {
    renderRestricted(adminUser);
    expect(screen.queryByTestId("kumiko-screen-access-denied")).toBeNull();
  });
});
