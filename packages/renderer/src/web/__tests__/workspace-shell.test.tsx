import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import type { FeatureSchema, WorkspaceSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { useBrowserNavApi } from "../app/nav.tsx";
import {
  filterByAccess,
  firstNavScreenId,
  resolveDefaultId,
  WorkspaceShell,
} from "../layout/workspace-shell.tsx";
import { WorkspaceSwitcher } from "../layout/workspace-switcher.tsx";
import { click, createMockDispatcher, render, renderWithSidebar, screen } from "./test-utils.tsx";

// The tests share window.history; reset so URL-driven workspace state does not leak.
const openUrl = (url: string) => window.history.replaceState(null, "", url);
beforeEach(() => openUrl("/"));

type Definition = WorkspaceSchema["definition"];

/** Workspace labelled like its id unless `extra` names it; without `access` it is open. */
const workspace = (
  id: string,
  extra: Partial<Definition> = {},
  navMembers: readonly string[] = [],
): WorkspaceSchema => ({ definition: { id, label: id, ...extra }, navMembers });

const forRoles = (...roles: string[]) => ({ access: { roles } });
const openToAll = { access: { openToAll: { reason: "any signed-in test user" } } } as const;

// The switcher is a dropdown: the trigger shows only the active label, the list exists once open.
const switcher = () => screen.queryByTestId("workspace-switcher-trigger");
const activeWorkspace = () => switcher()?.textContent;
const openSwitcher = () => click(screen.getByTestId("workspace-switcher-trigger"));
const tabs = () =>
  screen
    .queryAllByTestId(/^workspace-tab-/)
    .map((tab) => [tab.textContent, tab.getAttribute("aria-checked")]);

describe("filterByAccess", () => {
  const dispatchers = [workspace("a", forRoles("dispatcher", "admin"))];

  test.each<[string, WorkspaceSchema[], string[], string[]]>([
    ["openToAll is shown to everyone", [workspace("a", openToAll)], [], ["a"]],
    ["undefined access is shown (engine convention)", [workspace("a")], [], ["a"]],
    ["any matching role is enough", dispatchers, ["admin"], ["a"]],
    ["hidden without a matching role", dispatchers, ["driver"], []],
    [
      "sorts by order, a workspace without order last",
      [["c", 3] as const, ["a", 1] as const, ["d"] as const, ["b", 2] as const].map(([id, order]) =>
        workspace(id, { order }),
      ),
      [],
      ["a", "b", "c", "d"],
    ],
  ])("%s", (_name, list, roles, expected) => {
    expect(filterByAccess(list, roles).map((entry) => entry.definition.id)).toEqual(expected);
  });
});

describe("resolveDefaultId", () => {
  const visible = [
    workspace("admin"),
    workspace("dispatch", { default: true }),
    workspace("driver"),
  ];

  test.each<[string, WorkspaceSchema[], string | undefined, string | undefined]>([
    ["preferred id wins when accessible", visible, "driver", "driver"],
    ["preferred id ignored when not visible", visible, "ghost", "dispatch"],
    ["default-flagged workspace without preference", visible, undefined, "dispatch"],
    ["first visible when none is flagged", [workspace("a"), workspace("b")], undefined, "a"],
    ["undefined when no workspaces are visible", [], undefined, undefined],
  ])("%s", (_name, list, preferred, expected) => {
    expect(resolveDefaultId(list, preferred)).toBe(expected);
  });
});

type Navs = NonNullable<FeatureSchema["navs"]>;

const feature = (featureName: string, navs: Navs, workspaces?: readonly WorkspaceSchema[]) => ({
  featureName,
  entities: {},
  screens: [],
  navs,
  workspaces,
});

test("firstNavScreenId: the screen of the first member with one, '' when there is none", () => {
  const app = {
    features: [
      feature("demo", [
        { id: "header", label: "Header" },
        // The screen, not the nav id, is the answer: the two differ.
        { id: "components", label: "Components", screen: "demo:screen:component-list" },
      ]),
    ],
  };
  const firstOf = (...ids: string[]) =>
    firstNavScreenId(
      app,
      ids.map((id) => `demo:nav:${id}`),
    );
  expect(firstOf("components")).toBe("component-list");
  expect(firstOf("header", "components")).toBe("component-list");
  // Only section headers: the caller must guard.
  expect(firstOf("header")).toBe("");
  // A nav-QN that drifted from the registered navs.
  expect(firstOf("ghost")).toBe("");
  expect(firstOf()).toBe("");
  expect(firstNavScreenId(app, undefined)).toBe("");
});

describe("WorkspaceSwitcher", () => {
  function mountSwitcher(...labels: string[]) {
    const onSelect = mock();
    const workspaces = labels.map((label) => workspace(label.toLowerCase(), { label }));
    renderWithSidebar(
      <WorkspaceSwitcher workspaces={workspaces} activeId="admin" onSelect={onSelect} />,
    );
    return onSelect;
  }

  test("renders nothing for a single workspace (no choice = no UI)", () => {
    mountSwitcher("Admin");
    expect(switcher()).toBeNull();
  });

  test("shows the active workspace; the dropdown lists all and reports the chosen id", async () => {
    const onSelect = mountSwitcher("Admin", "Driver");
    expect(activeWorkspace()).toBe("Admin");
    await openSwitcher();
    expect(tabs()).toEqual([
      ["Admin", "true"],
      ["Driver", "false"],
    ]);
    await click(screen.getByTestId("workspace-tab-driver"));
    expect(onSelect.mock.calls).toEqual([["driver"]]);
  });
});

type ShellProps = Omit<ComponentProps<typeof WorkspaceShell>, "brand" | "children">;

// Real `useBrowserNavApi`: the shell reads the workspace from the route, a stub would freeze tabs.
function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  return <NavProvider value={useBrowserNavApi({ hasWorkspaces: true })}>{children}</NavProvider>;
}

function mountShell(props: ShellProps, content: ReactNode = <p data-testid="content" />) {
  render(
    <BrowserNav>
      <WorkspaceShell brand={<div>Brand</div>} {...props}>
        {content}
      </WorkspaceShell>
    </BrowserNav>,
  );
}

const withRoles = (...roles: string[]) => ({ id: "u1", roles });
const admin = withRoles("admin");

const SYSTEM = "bmc:nav:system";
const ORDERS = "bmc:nav:orders";
const TOURS = "bmc:nav:tours";
const bmc = feature(
  "bmc",
  [
    { id: "system", label: "System", screen: "bmc:screen:system" },
    { id: "orders", label: "Orders", screen: "bmc:screen:orders" },
    { id: "tours", label: "Tours", screen: "bmc:screen:tours" },
  ],
  [
    workspace("admin", { order: 1, default: true, label: "Admin", ...forRoles("admin") }, [
      SYSTEM,
      ORDERS,
    ]),
    workspace("driver", { order: 2, label: "Driver", ...forRoles("driver") }, [TOURS]),
    workspace("dispatch", { order: 3, label: "Cockpit", ...forRoles("dispatcher", "admin") }, [
      ORDERS,
      TOURS,
    ]),
  ],
);

const shown = (...labels: string[]) =>
  labels.filter((label) => screen.queryAllByText(label).length > 0);
const shownNavs = () => shown("System", "Orders", "Tours");

describe("WorkspaceShell", () => {
  test("an admin starts in the default workspace and sees only its navs", () => {
    mountShell({ schema: bmc, user: admin });
    expect(activeWorkspace()).toBe("Admin");
    expect(shownNavs()).toEqual(["System", "Orders"]);
  });

  test("the switcher offers the accessible workspaces; a pick swaps navs and URL", async () => {
    mountShell({ schema: bmc, user: admin });
    await openSwitcher();
    expect(tabs()).toEqual([
      ["Admin", "true"],
      ["Cockpit", "false"],
    ]);
    await click(screen.getByTestId("workspace-tab-dispatch"));
    expect(shownNavs()).toEqual(["Orders", "Tours"]);
    expect(window.location.pathname).toBe("/dispatch/orders");
  });

  // Security regression: an empty allow-set must not mean "no filter" and leak admin navs.
  test.each<[string, ShellProps["user"], string[]]>([
    ["with access to one workspace lands there without a switcher", withRoles("driver"), ["Tours"]],
    ["without access to any workspace sees an empty sidebar", withRoles("nobody"), []],
  ])("a user %s", (_name, user, navs) => {
    mountShell({ schema: bmc, user });
    expect(switcher()).toBeNull();
    expect(shownNavs()).toEqual(navs);
  });

  test("a schema without workspaces shows all navs and no switcher", () => {
    mountShell({ schema: { ...bmc, workspaces: undefined }, user: admin });
    expect(shownNavs()).toEqual(["System", "Orders", "Tours"]);
    expect(document.querySelector('[data-kumiko-layout="workspace-switcher"]')).toBeNull();
  });

  test("initialWorkspaceId picks a non-default workspace at mount", () => {
    mountShell({ schema: bmc, user: admin, initialWorkspaceId: "dispatch" });
    expect(activeWorkspace()).toBe("Cockpit");
  });

  test("navBadges pass through to their nav entry only", () => {
    mountShell({ schema: bmc, user: admin, navBadges: new Map([["orders", <span>3</span>]]) });
    const rows = [...document.querySelectorAll("li")].map((row) => row.textContent);
    // Without an icon the first letter precedes the label, for the collapsed rail.
    expect(rows).toEqual(["Admin", "OOrders3", "SSystem", "System"]);
  });

  test("renders exactly one main landmark with the content, the header stands outside it", () => {
    mountShell({ schema: bmc, user: admin });
    const main = screen.getByRole("main");
    expect(main.contains(screen.getByTestId("content"))).toBe(true);
    const header = document.querySelector("header");
    expect(header).toBeTruthy();
    expect(main.contains(header)).toBe(false);
  });

  // fill={false} is the way back to page scroll, so no viewport-lock classes.
  test.each([
    ["fill is the default and locks", undefined, true],
    ["fill={false} does not lock", false, false],
  ])("%s root and inset to the viewport", (_name, fill, locked) => {
    mountShell({ schema: bmc, user: admin, fill });
    const classesOf = (slot: string) => document.querySelector(`[data-slot="${slot}"]`)?.classList;
    expect(classesOf("sidebar-wrapper")?.contains("h-svh")).toBe(locked);
    expect(classesOf("sidebar-inset")?.contains("min-h-0")).toBe(locked);
  });

  test("with fill the main landmark scrolls by itself", () => {
    mountShell({ schema: bmc, user: admin });
    const classes = [...screen.getByRole("main").classList];
    expect(classes).toEqual(expect.arrayContaining(["min-h-0", "flex-1", "overflow-auto"]));
  });
});

describe("WorkspaceShell and the URL", () => {
  test.each<[string, string, string]>([
    ["/<workspace>/<screen> wins over the default", "/dispatch/orders", "Cockpit"],
    ["/<unknown-workspace> falls through to the default", "/ghost/whatever", "Admin"],
  ])("%s", (_name, url, label) => {
    openUrl(url);
    mountShell({ schema: bmc, user: admin });
    expect(activeWorkspace()).toBe(label);
  });

  // Without the /<workspace>/ prefix nav links are flat, and the parser misreads them. A pushState
  // for this fill would trap the user in a back-loop, hence the history length.
  test.each(["/", "/admin"])("%s is filled to the default screen without an entry", (url) => {
    openUrl(url);
    const before = window.history.length;
    mountShell({ schema: bmc, user: admin });
    expect(window.location.pathname).toBe("/admin/system");
    expect(window.history.length).toBe(before);
  });

  test("popstate (back/forward) updates the active workspace", () => {
    openUrl("/admin/system");
    mountShell({ schema: bmc, user: admin });
    expect(activeWorkspace()).toBe("Admin");
    // pushState alone does not fire popstate.
    act(() => {
      window.history.pushState(null, "", "/dispatch/orders");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(activeWorkspace()).toBe("Cockpit");
  });
});

describe("WorkspaceShell navs", () => {
  const listNav = (id: string, label: string) => ({
    id,
    label,
    target: { featureId: "any", action: id },
  });
  const orders = feature("orders", [listNav("list", "Order List")]);
  const fleet = feature("fleet", [listNav("vehicles", "Vehicles")]);
  const solo = (...navMembers: string[]) =>
    workspace("admin", { label: "Admin", default: true }, navMembers);

  // Each nav is qualified with its own featureName, else fleet:nav:vehicles never matches.
  test.each([
    [
      ["orders:nav:list", "fleet:nav:vehicles"],
      ["Order List", "Vehicles"],
    ],
    [["orders:nav:list"], ["Order List"]],
  ])("a workspace with members %p of two features shows %p", (members, labels) => {
    const workspaces = [solo(...members), workspace("dispatch", {}, ["fleet:nav:vehicles"])];
    mountShell({ schema: { features: [orders, fleet], workspaces }, user: admin });
    expect(shown("Order List", "Vehicles")).toEqual(labels);
  });

  // The backwards-compatible form: toAppSchema promotes the workspaces of a single feature.
  test("a nested child whose parent is no member surfaces as a top-level entry", () => {
    const products = { ...listNav("products", "Products"), parent: "catalog" };
    const navs = [{ id: "catalog", label: "Catalog" }, products];
    mountShell({ schema: feature("shop", navs, [solo("shop:nav:products")]), user: withRoles() });
    expect(shown("Products", "Catalog")).toEqual(["Products"]);
  });

  const demo = feature("demo", [{ id: "list", label: "List" }], [solo("demo:nav:list")]);

  test("an active target in the URL renders the EditorPanel instead of the content", () => {
    // A complete workspace+screen path, else the default fill drops the searchParams.
    openUrl("/admin/x?t=demo:edit&a_id=1");
    mountShell({ schema: demo, user: withRoles() });
    // No resolver for demo:edit, so this is the EditorPanel fallback.
    screen.getByRole("heading", { name: "Editor" });
    expect(screen.queryByTestId("content")).toBeNull();
  });

  test("sidebarFooter stands in a bordered slot, absent without the prop", () => {
    const footerSlot = () => document.querySelector("[data-kumiko-layout='sidebar-footer']");
    mountShell({ schema: demo, user: withRoles(), sidebarFooter: <p>v1.2.3</p> });
    expect(footerSlot()?.textContent).toBe("v1.2.3");
    expect(footerSlot()?.className).toContain("border-t");
  });

  test("without sidebarFooter there is no footer slot", () => {
    mountShell({ schema: demo, user: withRoles() });
    expect(document.querySelector("[data-kumiko-layout='sidebar-footer']")).toBeNull();
  });
});

// The shell passes user.roles on, so KumikoScreen can gate screens at render time.
describe("WorkspaceShell passes the user's roles to its content", () => {
  test.each([
    ["no user prop", undefined, 1],
    ["a user with the role", admin, 0],
  ])("%s", (_name, user, denials) => {
    const restricted: EntityListScreenDefinition = {
      id: "restricted",
      type: "entityList",
      entity: "x",
      columns: [],
      ...forRoles("admin"),
    };
    const schema = { ...feature("bmc", [], []), screens: [restricted] };
    mountShell(
      { schema, user },
      <DispatcherProvider dispatcher={createMockDispatcher()}>
        <KumikoScreen schema={schema} qn="bmc:screen:restricted" />
      </DispatcherProvider>,
    );
    expect(screen.queryAllByTestId("kumiko-screen-access-denied")).toHaveLength(denials);
  });
});
