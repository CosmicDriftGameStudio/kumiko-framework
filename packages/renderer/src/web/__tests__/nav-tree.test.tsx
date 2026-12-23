//
// NavTree: sidebar navigation from the schema. It enforces two contracts:
//   1. A section header (parent without a screen) plus child collapse via
//      chevron click, with state local to NavTree.
//   2. The active state applies to a node with a screen when nav.route's
//      screenId matches (standard sidebar behavior).

import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  type Mock,
  spyOn,
  test,
} from "bun:test";
import type {
  NavIconKey,
  TargetRef,
  TreeAction,
  TreeChildrenSubscribe,
  TreeNode,
} from "@cosmicdrift/kumiko-framework/engine";
import { act } from "@testing-library/react";
import type { ReactNode } from "react";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import type { FeatureSchema, LiveEventSubscriber, NavApi } from "../../index.ts";
import {
  createStaticLocaleResolver,
  LiveEventsProvider,
  LocaleProvider,
  NavProvider,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { NavProvidersProvider } from "../app/nav-providers-context.tsx";
import { NavTree } from "../layout/nav-tree.tsx";
import { ShellNavStyleProvider } from "../layout/shell-style.tsx";
import { setDispatchListener } from "../layout/target-resolver-stub.tsx";
import { fireEvent, renderWithSidebar as render, screen } from "./test-utils.tsx";

beforeEach(() => {
  window.sessionStorage.clear();
});

type Navs = NonNullable<FeatureSchema["navs"]>;
type Screens = FeatureSchema["screens"];

const entityList = (id: string, entity = "x"): Screens[number] => ({
  id,
  type: "entityList",
  entity,
  columns: [],
});
const listScreens = (...ids: string[]): Screens => ids.map((id) => entityList(id));

function schemaOf(navs: Navs, screens: Screens, featureName = "showcase"): FeatureSchema {
  return { featureName, entities: {}, screens, navs };
}

/** Top-level navs, each with its own list screen of the same id. */
function flatNav(...navs: { id: string; label: string; icon?: NavIconKey }[]): FeatureSchema {
  return schemaOf(
    navs.map((nav, i) => ({ ...nav, screen: nav.id, order: i })),
    listScreens(...navs.map((nav) => nav.id)),
  );
}

function renderTree(schema: FeatureSchema) {
  return render(<NavTree schema={schema} />);
}

// "data" is a section (no screen, children), "items" a link parent with its own chevron.
const nestedSchema = schemaOf(
  [
    { id: "data", label: "Data", order: 10 },
    { id: "items", label: "Items", parent: "data", screen: "items", order: 10 },
    { id: "active", label: "Active", parent: "items", screen: "active", order: 10 },
    { id: "backlog", label: "Backlog", parent: "items", screen: "backlog", order: 20 },
  ],
  listScreens("items", "active", "backlog"),
);

const gated = (id: string, label: string, order: number, ...roles: string[]) => ({
  id,
  label,
  screen: id,
  order,
  ...(roles.length > 0 && { access: { roles } }),
});
const roleGatedSchema = schemaOf(
  [
    gated("public", "Public", 10),
    gated("admin", "Admin", 20, "Admin"),
    gated("sysadmin", "Sysadmin", 30, "SystemAdmin"),
  ],
  listScreens("public", "admin", "sysadmin"),
);

// Regression: DefaultAppShell did not pass the user prop through, so every role-gated
// entry was hidden — the same as for an anonymous user.
describe("NavTree role-gating", () => {
  test.each([
    ["SystemAdmin and User", ["SystemAdmin", "User"], ["Public", "Sysadmin"]],
    ["Admin", ["Admin"], ["Public", "Admin"]],
    ["no user prop (anonymous)", undefined, ["Public"]],
    ["overlapping roles", ["Admin", "SystemAdmin", "User"], ["Public", "Admin", "Sysadmin"]],
  ])("%s sees exactly its entries", (_name, roles, visible) => {
    render(<NavTree schema={roleGatedSchema} {...(roles && { user: { id: "u1", roles } })} />);

    const shown = ["Public", "Admin", "Sysadmin"].filter((label) => screen.queryByText(label));
    expect(shown).toEqual(visible);
  });
});

// Lucide tags every icon's <svg> with `lucide-<slug>`: asserting on it catches a
// NAV_ICONS entry that points at the wrong (or a duplicate) component.
// Keys whose lucide slug differs from `lucide-<key>`.
const LUCIDE_SLUG: Readonly<Record<string, string>> = {
  dashboard: "layout-dashboard",
  key: "key-round",
  share: "share-2",
};

function navIconSvgs(container: HTMLElement): SVGElement[] {
  return Array.from(container.querySelectorAll("svg")).filter(
    (svg) => !(svg.getAttribute("class") ?? "").includes("lucide-drawn-search"),
  );
}

function expectNavIcons(container: HTMLElement, iconKeys: readonly string[]): void {
  const classes = navIconSvgs(container).map((svg) => svg.getAttribute("class") ?? "");
  expect(classes).toHaveLength(iconKeys.length);
  iconKeys.forEach((key, i) => {
    expect(classes[i]).toContain(`lucide-${LUCIDE_SLUG[key] ?? key}`);
  });
}

const dashboardNav = { id: "dash", label: "Dash", icon: "dashboard" } as const;
const plainNav = { id: "plain", label: "Plain" };

describe("NavTree", () => {
  let warnSpy: Mock<typeof console.warn>;
  beforeEach(() => {
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    // spyOn reuses the mock for the same target, so history would leak between tests.
    warnSpy.mockClear();
  });
  afterAll(() => {
    warnSpy.mockRestore();
  });

  test("Section-Header (parent without screen) is a static label, children visible", () => {
    renderTree(nestedSchema);

    // Collapse belongs on items with children, not on the section (sidebar-07 pattern).
    expect(screen.getByText("Data").closest("button")).toBeNull();
    screen.getByText("Items");
    screen.getByText("Active");
    screen.getByText("Backlog");
  });

  test("Each Nav-label span carries title === Label, so truncated entries are readable", () => {
    const labels = [
      "Quarterly consolidated financial reporting overview",
      "Extraordinarily long linked parent entry label",
      "Deeply nested child screen with a very long label",
      "Nested grouping entry without a screen but long label",
      "Grandchild below the nested grouping entry label",
    ] as const;
    renderTree(
      schemaOf(
        [
          { id: "section", label: labels[0], order: 10 },
          { id: "top", label: labels[1], parent: "section", screen: "top", order: 10 },
          { id: "child", label: labels[2], parent: "top", screen: "child", order: 10 },
          { id: "group", label: labels[3], parent: "top", order: 20 },
          { id: "grandchild", label: labels[4], parent: "group", screen: "grandchild", order: 10 },
        ],
        listScreens("top", "child", "grandchild"),
      ),
    );

    // labels[0] is a static section heading, not a nav entry span.
    for (const label of labels.slice(1)) {
      expect(screen.getByText(label).getAttribute("title")).toBe(label);
    }
  });

  test("Parent with Screen + children — Chevron click toggles, without navigation", () => {
    renderTree(nestedSchema);
    screen.getByText("Active");
    screen.getByText("Backlog");

    // Only "items" has a chevron with an Expand/Collapse aria-label.
    const chevronButtons = screen.getAllByRole("button", { name: /Expand|Collapse/ });
    expect(chevronButtons.length).toBe(1);
    fireEvent.click(chevronButtons[0] as HTMLButtonElement);

    expect(screen.queryByText("Active")).toBeNull();
    expect(screen.queryByText("Backlog")).toBeNull();
    screen.getByText("Items");
  });

  test("Nav entry with a known icon renders a Lucide icon; without an icon, only the label", () => {
    const { container } = renderTree(flatNav(dashboardNav, plainNav));

    expect(container.querySelector(".rounded-full")).toBeNull();
    expectNavIcons(container, ["dashboard"]);
  });

  // server/mail/rocket come from ConfigKey mask.icon (config settings hub), download/upload
  // from feature navs: a missing NAV_ICONS entry renders the nav blank.
  test.each<[string, NavIconKey[]]>([
    ["money-horse credit groups/tenants", ["layers", "building"]],
    ["custom-fields / api-tokens", ["tag", "key"]],
    ["config/SMTP and export nav", ["server", "mail", "download", "upload", "rocket"]],
    ["Share-/Branding-Nav", ["palette", "link", "share"]],
    ["delivery log, profile picker, caps", ["send", "shield-check", "gauge"]],
  ])("icons resolve without warning: %s", (_name, icons) => {
    const navs = icons.map((icon) => ({ id: icon, label: `Nav ${icon}`, icon }));
    const { container } = renderTree(flatNav(...navs));

    expectNavIcons(container, icons);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test("Unknown icon key falls back to plain text (no svg), but displays a warning", () => {
    // Deliberately unregistered: asserts the runtime fallback, not the NavIconKey type.
    const icon = "does-not-exist" as NavIconKey;
    const { container } = renderTree(flatNav({ id: "x", label: "X", icon }));

    expect(navIconSvgs(container)).toHaveLength(0);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Nav entry "showcase:nav:x" references icon "does-not-exist"'),
    );
  });

  test.each([
    ["known icon key does not warn", dashboardNav],
    ["No icon set does NOT warn (Bundled Features without an icon are fine)", plainNav],
  ])("%s", (_name, nav) => {
    renderTree(flatNav(nav));

    expect(warnSpy).not.toHaveBeenCalled();
  });
});

// The app supplies a ReactNode per bare nav id (lastSegment of the qualified name).
describe("NavTree navBadges (Runtime-Badge-Slot)", () => {
  const badgeSchema = flatNav({ id: "tarif", label: "Tarif & Limits" }, plainNav);

  test("Badge keyed to bare nav-id appears in the matching item, not in others", () => {
    render(<NavTree schema={badgeSchema} navBadges={new Map([["tarif", <span>Pro</span>]])} />);

    const badge = screen.getByText("Pro");
    expect(screen.getByText("Tarif & Limits").closest("li")?.textContent).toContain("Pro");
    expect(screen.getByText("Plain").closest("li")?.textContent).not.toContain("Pro");
    // ml-auto pushes the slot right while the badge itself must not shrink away.
    expect(badge.parentElement?.className).toContain("ml-auto");
  });

  test("Without navBadges → no badge slot", () => {
    renderTree(badgeSchema);

    expect(screen.queryByText("Pro")).toBeNull();
  });

  test("Key without a matching item → nothing (silent), remaining items render normally", () => {
    const badges = new Map([["does-not-exist", <span>Ghost</span>]]);
    render(<NavTree schema={badgeSchema} navBadges={badges} />);

    expect(screen.queryByText("Ghost")).toBeNull();
    screen.getByText("Tarif & Limits");
  });
});

function onRoute(screenId: string, schema: FeatureSchema, entityId?: string) {
  const nav: NavApi = createStubNav({ route: { screenId } });
  const value = entityId === undefined ? nav : { ...nav, route: { screenId, entityId } };
  return (
    <NavProvider value={value}>
      <NavTree schema={schema} />
    </NavProvider>
  );
}

const twoContainerSchema = schemaOf(
  [
    { id: "a-list", label: "AList", screen: "a-list", order: 10 },
    { id: "a-child", label: "AChild", parent: "a-list", screen: "a-child", order: 10 },
    { id: "a-child-two", label: "AChildTwo", parent: "a-list", screen: "a-child-two", order: 20 },
    { id: "b-list", label: "BList", screen: "b-list", order: 20 },
    { id: "b-child", label: "BChild", parent: "b-list", screen: "b-child", order: 10 },
  ],
  listScreens("a-list", "a-child", "a-child-two", "b-list", "b-child"),
);

function collapseButton(label: string): HTMLButtonElement {
  const item = screen.getByText(label).closest("li");
  const button = item?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  if (button === null || button === undefined) throw new Error(`no chevron for ${label}`);
  return button;
}

const search = (value: string) =>
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });

describe("NavTree collapse state survives remount and navigation", () => {
  test("a container the user collapsed stays collapsed after the tree remounts", () => {
    const first = renderTree(twoContainerSchema);
    fireEvent.click(collapseButton("AList"));
    expect(screen.queryByText("AChild")).toBeNull();
    first.unmount();

    renderTree(twoContainerSchema);
    expect(screen.queryByText("AChild")).toBeNull();
    screen.getByText("BChild");
  });

  test("navigating into a collapsed container opens only that container", () => {
    const view = render(onRoute("b-list", twoContainerSchema));
    fireEvent.click(collapseButton("AList"));
    fireEvent.click(collapseButton("BList"));
    expect(screen.queryByText("AChild")).toBeNull();
    expect(screen.queryByText("BChild")).toBeNull();

    view.rerender(onRoute("a-child", twoContainerSchema));

    screen.getByText("AChild");
    expect(screen.queryByText("BChild")).toBeNull();
  });

  test("remounting on the same screen keeps its container collapsed, a screen change opens", () => {
    const onAChild = onRoute("a-child", twoContainerSchema);
    const first = render(onAChild);
    fireEvent.click(collapseButton("AList"));
    expect(screen.queryByText("AChild")).toBeNull();
    first.unmount();

    const second = render(onAChild);
    expect(screen.queryByText("AChild")).toBeNull();

    second.rerender(onRoute("a-child-two", twoContainerSchema));
    screen.getByText("AChild");
    screen.getByText("AChildTwo");
  });

  test("the search filter opens everything temporarily, clearing it restores the state", () => {
    renderTree(twoContainerSchema);
    fireEvent.click(collapseButton("AList"));

    search("AChild");
    screen.getByText("AChild");
    search("");

    expect(screen.queryByText("AChild")).toBeNull();
    screen.getByText("BChild");
  });
});

describe("NavTree scrolls the active entry into view", () => {
  let scrolled: { readonly label: string | null; readonly options: unknown }[] = [];
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
      const label = this.querySelector("span[title]")?.getAttribute("title") ?? null;
      scrolled.push({ label, options });
    };
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView;
  });

  test("on mount, also when the entry sits in a container the user collapsed", () => {
    const first = renderTree(twoContainerSchema);
    fireEvent.click(collapseButton("BList"));
    first.unmount();

    render(onRoute("b-child", twoContainerSchema));

    expect(scrolled).toEqual([{ label: "BChild", options: { block: "nearest" } }]);
  });

  test("on a route change, and not again when the user collapses another container", () => {
    const view = render(onRoute("a-child", twoContainerSchema));
    view.rerender(onRoute("b-child", twoContainerSchema));
    fireEvent.click(collapseButton("AList"));

    expect(scrolled.map((entry) => entry.label)).toEqual(["AChild", "BChild"]);
  });
});

function marker(label: string) {
  const link = screen.getByText(label).closest("a");
  if (!link) throw new Error(`no link for ${label}`);
  return { active: link.getAttribute("data-active"), current: link.getAttribute("aria-current") };
}

const userList = entityList("user-list", "profile");
const userEdit = (entity: string, listScreenId?: string): Screens[number] => ({
  id: "user-edit",
  type: "entityEdit",
  entity,
  ...(listScreenId !== undefined && { listScreenId }),
  layout: { sections: [{ fields: [] }] },
});
const usersNav = { id: "user-list", label: "Users", screen: "user-list", order: 10 };
const userEditNav = (label: string) => ({
  id: "user-edit",
  label,
  screen: "user-edit",
  order: 20,
});

describe("NavTree active-marker parent fallback", () => {
  test("screen without its own nav entry highlights the parent, without aria-current", () => {
    // A different entity than "user-list": only the explicit listScreenId may resolve this.
    const screens = [userList, userEdit("user-detail", "user-list")];

    render(onRoute("user-edit", schemaOf([usersNav], screens)));

    expect(marker("Users")).toEqual({ active: "true", current: null });
  });

  test("screen with its own nav entry marks itself and keeps aria-current=page", () => {
    const navs = [usersNav, userEditNav("Edit User")];

    render(onRoute("user-edit", schemaOf(navs, [userList, userEdit("profile")])));

    expect(marker("Edit User")).toEqual({ active: "true", current: "page" });
    expect(marker("Users")).toEqual({ active: "false", current: null });
  });

  test("editing an existing record marks the list, not the edit screen's own nav entry", () => {
    const navs = [usersNav, userEditNav("Add User")];
    const screens = [userList, userEdit("profile", "user-list")];

    render(onRoute("user-edit", schemaOf(navs, screens), "u1"));

    expect(marker("Users").active).toBe("true");
    expect(marker("Add User").active).toBe("false");
  });

  test("explicit listScreenId on an actionForm beats the rowAction heuristic", () => {
    const approve = {
      kind: "navigate",
      id: "approve",
      label: "kumiko.actions.view",
      screen: "invoice-approve",
      entityId: "id",
    } as const;
    const invoiceList = { type: "entityList", entity: "invoice", columns: [] } as const;
    const screens: Screens = [
      { ...invoiceList, id: "invoice-list", rowActions: [approve] },
      { ...invoiceList, id: "invoice-archive" },
      {
        id: "invoice-approve",
        type: "actionForm",
        handler: "billing:write:invoice:approve",
        listScreenId: "invoice-archive",
        fields: { notes: { type: "text" } },
        layout: { sections: [{ fields: ["notes"] }] },
      },
    ];
    const navs = [
      { id: "invoice-list", label: "Invoices", screen: "invoice-list", order: 10 },
      { id: "invoice-archive", label: "Archive", screen: "invoice-archive", order: 20 },
    ];

    render(onRoute("invoice-approve", schemaOf(navs, screens, "billing")));

    expect(marker("Archive")).toEqual({ active: "true", current: null });
    expect(marker("Invoices").active).toBe("false");
  });
});

// Visual-tree merge: target dispatch, lazy provider children, createAction (+) and the
// SSE treeEntities refresh that adds new nodes live.
type LiveCb = Parameters<LiveEventSubscriber>[1];

function controllableLiveEvents(): {
  readonly subscribe: LiveEventSubscriber;
  fire(entity: string): void;
} {
  const listeners = new Map<string, Set<LiveCb>>();
  const subscribe: LiveEventSubscriber = (entity, cb) => {
    const set = listeners.get(entity) ?? new Set<LiveCb>();
    set.add(cb);
    listeners.set(entity, set);
    return () => {
      set.delete(cb);
    };
  };
  return {
    subscribe,
    fire(entity) {
      // NavTree ignores the event argument, the cast only bridges the signatures.
      for (const cb of listeners.get(entity) ?? []) (cb as () => void)();
    },
  };
}

async function fireAndFlushCoalesced(
  live: ReturnType<typeof controllableLiveEvents>,
  entity: string,
  times = 1,
): Promise<void> {
  jest.useFakeTimers();
  try {
    await act(async () => {
      for (let i = 0; i < times; i++) live.fire(entity);
      jest.advanceTimersByTime(LIVE_REFETCH_COALESCE_MS);
    });
  } finally {
    jest.useRealTimers();
  }
}

function pageLeaf(slug: string): TreeNode {
  return { label: slug, target: { featureId: "cms", action: "edit", args: { slug } } };
}

const providerOf =
  (nodes: () => readonly TreeNode[], cleanup = () => {}): TreeChildrenSubscribe =>
  () =>
  (emit) => {
    emit(nodes());
    return cleanup;
  };

const createPage = {
  icon: "plus",
  label: "New page",
  target: { featureId: "cms", action: "create", args: { folder: "" } },
} as const;

// A `provider: true` node "Content" (QN "cms:nav:content"); the provider supplies children.
const contentSchema = (createAction: Navs[number]["createAction"] = createPage) =>
  schemaOf(
    [{ id: "content", label: "Content", order: 10, provider: true, createAction }],
    listScreens("new-page"),
    "cms",
  );

async function mountDynamic({
  schema = contentSchema(),
  nodes = () => [pageLeaf("apex")],
  provider = providerOf(nodes),
  live,
}: {
  schema?: FeatureSchema;
  nodes?: () => readonly TreeNode[];
  provider?: TreeChildrenSubscribe;
  live?: LiveEventSubscriber;
} = {}): Promise<ReturnType<typeof render>> {
  const inner: ReactNode = (
    <NavProvidersProvider
      value={new Map([["cms:nav:content", provider]])}
      {...(live && { entities: new Map([["cms:nav:content", ["text-block"]]]) })}
    >
      <NavTree schema={schema} />
    </NavProvidersProvider>
  );
  // The nearest LiveEventsProvider wins over the no-op one from DefaultProviders.
  const ui = live ? <LiveEventsProvider value={live}>{inner}</LiveEventsProvider> : inner;
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(ui);
  });
  if (!result) throw new Error("render did not run");
  return result;
}

async function mountTranslated(nodes: readonly TreeNode[]): Promise<void> {
  await act(async () => {
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[{ en: { "cms.folder.legal": "Legal notices" } }]}
      >
        <NavProvidersProvider value={new Map([["cms:nav:content", providerOf(() => nodes)]])}>
          <NavTree schema={contentSchema()} />
        </NavProvidersProvider>
      </LocaleProvider>,
    );
  });
}

const legalFolder = {
  label: "legal",
  labelKey: "cms.folder.legal",
  children: [pageLeaf("imprint")],
};

describe("NavTree dynamic provider nodes", () => {
  let dispatched: TargetRef | undefined;
  let restoreDispatch: () => void;
  let warnSpy: Mock<typeof console.warn>;
  beforeEach(() => {
    dispatched = undefined;
    restoreDispatch = setDispatchListener((target) => {
      dispatched = target;
    });
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    warnSpy.mockClear();
  });
  afterEach(() => {
    restoreDispatch();
    warnSpy.mockRestore();
  });

  test("provider:true node lazily loads and renders its children (default-expanded)", async () => {
    await mountDynamic({ nodes: () => [pageLeaf("apex"), pageLeaf("hero")] });

    screen.getByText("Content");
    screen.getByText("apex");
    screen.getByText("hero");
  });

  test("a provider node without a registered provider shows the translated error", async () => {
    await act(async () => {
      render(
        <NavProvidersProvider value={new Map()}>
          <NavTree schema={contentSchema()} />
        </NavProvidersProvider>,
      );
    });

    screen.getByText("Could not load this section.");
  });

  test("a provider that has not emitted yet shows the translated loading line", async () => {
    await mountDynamic({ provider: () => () => () => {} });

    screen.getByText("Loading…");
  });

  test("a provider node's labelKey is translated if the bundle has it, else label", async () => {
    const marketing = {
      label: "Marketing",
      labelKey: "cms.folder.Marketing",
      children: [pageLeaf("hero")],
    };
    await mountTranslated([legalFolder, marketing]);

    screen.getByText("Legal notices");
    expect(screen.queryByText("legal")).toBeNull();
    screen.getByText("Marketing");
  });

  test("the search filter finds a provider node by its translated labelKey", async () => {
    await mountTranslated([legalFolder, { label: "Marketing", children: [pageLeaf("hero")] }]);

    search("notices");

    screen.getByText("Legal notices");
    expect(screen.queryByText("Marketing")).toBeNull();
  });

  test("createAction renders a plus button that dispatches its target", async () => {
    await mountDynamic();

    fireEvent.click(screen.getByRole("button", { name: "New page" }));

    expect(dispatched).toEqual({ featureId: "cms", action: "create", args: { folder: "" } });
  });

  const newPageByScreen = { icon: "plus", label: "New page", screen: "cms:screen:new-page" };
  const heroActions = schemaOf(
    [
      {
        id: "hero",
        label: "Hero",
        order: 10,
        actions: [{ icon: "edit", label: "Edit hero", screen: "cms:screen:hero" }],
      },
    ],
    listScreens("hero"),
    "cms",
  );

  test.each([
    ["createAction", contentSchema(newPageByScreen), "New page", "/new-page"],
    ["actions[] entry", heroActions, "Edit hero", "/hero"],
  ])("%s with screen links to the route, no dispatch", async (_name, schema, name, href) => {
    await mountDynamic({ schema });

    const link = screen.getByRole("link", { name });
    expect(link.getAttribute("href")).toBe(href);
    fireEvent.click(link);
    expect(dispatched).toBeUndefined();
  });

  const heroWithAction = (action: TreeAction) =>
    schemaOf([{ id: "hero", label: "Hero", order: 10, actions: [action] }], [], "cms");

  // Boot validates screen XOR target, but a schema handed straight to NavTree (or a
  // provider-emitted node) bypasses that: no dead button, warn once, drop the action.
  test("actions[] entry without screen and target renders nothing and warns once", async () => {
    const broken = { icon: "edit", label: "Broken action" } as TreeAction;

    await mountDynamic({ schema: heroWithAction(broken) });

    expect(screen.queryByRole("button", { name: "Broken action" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Broken action" })).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("Broken action");
  });

  test("actions[] entry with screen and target renders the link and warns", async () => {
    const ambiguous = {
      icon: "edit",
      label: "Ambiguous action",
      screen: "cms:screen:hero-edit",
      target: { featureId: "cms", action: "edit" },
    } as unknown as TreeAction;

    await mountDynamic({ schema: heroWithAction(ambiguous) });

    screen.getByRole("link", { name: "Ambiguous action" });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("Ambiguous action");
    expect(warnSpy.mock.calls[0]?.[0]).toContain('both "screen" and "target"');
  });

  test("target node dispatches on click (instead of a route link)", async () => {
    const target = { featureId: "cms", action: "edit", args: { slug: "hero" } };
    const hero = { id: "hero", label: "Hero", order: 10, target };
    await mountDynamic({ schema: schemaOf([hero], [], "cms") });

    fireEvent.click(screen.getByText("Hero"));

    expect(dispatched).toEqual({ featureId: "cms", action: "edit", args: { slug: "hero" } });
  });

  test("SSE treeEntities refresh shows newly created nodes live in the nav", async () => {
    let pages = ["apex", "hero"];
    const live = controllableLiveEvents();
    await mountDynamic({ nodes: () => pages.map(pageLeaf), live: live.subscribe });
    screen.getByText("apex");
    expect(screen.queryByText("pricing")).toBeNull();

    pages = ["apex", "hero", "pricing"];
    await fireAndFlushCoalesced(live, "text-block");

    screen.getByText("pricing");
  });

  test("Provider subscription is cleaned up on re-fire + unmount (no leak)", async () => {
    // active() instead of fixed counts stays robust against StrictMode double mounting.
    let subscribes = 0;
    let unsubscribes = 0;
    const active = (): number => subscribes - unsubscribes;
    const provider = providerOf(
      () => {
        subscribes += 1;
        return [pageLeaf("apex")];
      },
      () => {
        unsubscribes += 1;
      },
    );
    const live = controllableLiveEvents();
    const view = await mountDynamic({ provider, live: live.subscribe });
    expect(active()).toBe(1);

    const before = subscribes;
    await fireAndFlushCoalesced(live, "text-block");
    expect(subscribes).toBeGreaterThan(before);
    expect(active()).toBe(1);

    await act(async () => {
      view.unmount();
    });
    expect(active()).toBe(0);
  });
});

describe("NavTree live refresh coalescing", () => {
  test("a burst of entity events re-subscribes the provider once, nodes stay", async () => {
    let subscribes = 0;
    const nodes = () => {
      subscribes += 1;
      return [pageLeaf("apex")];
    };
    const live = controllableLiveEvents();
    await mountDynamic({ nodes, live: live.subscribe });
    const before = subscribes;

    await fireAndFlushCoalesced(live, "text-block", 5);

    expect(subscribes).toBe(before + 1);
    screen.getByText("apex");
  });
});

// The actions container clears the collapse chevron via `right-7`; only a node without
// a chevron may use the narrower `right-1`.
describe("NavTree Actions-Positionierung", () => {
  const subPageHero = schemaOf(
    [
      {
        id: "hero",
        label: "Hero",
        order: 10,
        screen: "hero",
        createAction: {
          icon: "plus",
          label: "New sub-page",
          target: { featureId: "cms", action: "create", args: {} },
        },
      },
    ],
    listScreens("hero"),
    "cms",
  );

  test.each([
    ["Expandable node (with Chevron)", contentSchema(), "New page", "right-7", "right-1"],
    ["Non-expandable node (no Chevron)", subPageHero, "New sub-page", "right-1", "right-7"],
  ])("%s", async (_name, schema, button, spacing, otherSpacing) => {
    await mountDynamic({ schema });

    const actionsContainer = screen.getByRole("button", { name: button }).parentElement;
    expect(actionsContainer?.className).toContain(spacing);
    expect(actionsContainer?.className).not.toContain(otherSpacing);
  });
});

// The search field is the tree's only input; its role avoids depending on the i18n placeholder.
describe("NavTree Suchfeld", () => {
  test("Filter hides non-matches, keeps matches + their ancestors", () => {
    renderTree(nestedSchema);

    search("active");

    screen.getByText("Active");
    expect(screen.queryByText("Backlog")).toBeNull();
    screen.getByText("Items");
    screen.getByText("Data");
  });

  test("Filter with no matches clears the tree; clearing it restores everything", () => {
    renderTree(nestedSchema);

    search("zzz-nichts");
    expect(screen.queryByText("Items")).toBeNull();
    expect(screen.queryByText("Data")).toBeNull();

    search("");
    screen.getByText("Backlog");
    screen.getByText("Data");
  });
});

describe("NavTree folder-open Icon", () => {
  test("Folder node shows folder-open when expanded, folder when collapsed", async () => {
    const folder = { label: "page", icon: "folder", children: [pageLeaf("hero")] };
    const { container } = await mountDynamic({ nodes: () => [folder] });
    expect(container.querySelector(".lucide-folder-open")).toBeTruthy();
    expect(container.querySelector(".lucide-folder")).toBeNull();

    // Only the "page" subfolder has an aria-labeled chevron.
    const chevron = screen.getByRole("button", { name: /Expand|Collapse/ });
    await act(async () => {
      fireEvent.click(chevron);
    });

    expect(container.querySelector(".lucide-folder")).toBeTruthy();
    expect(container.querySelector(".lucide-folder-open")).toBeNull();
  });
});

describe("NavTree top-level runs", () => {
  const runSchema = schemaOf(
    [
      { id: "one", label: "One", screen: "one", order: 10 },
      { id: "two", label: "Two", screen: "two", order: 20 },
      { id: "section", label: "Section", order: 30 },
      { id: "inside", label: "Inside", parent: "section", screen: "inside", order: 10 },
      { id: "three", label: "Three", screen: "three", order: 40 },
      { id: "content", label: "Content", order: 50, provider: true },
    ],
    listScreens("one", "two", "inside", "three"),
    "runs",
  );

  const menuLists = (container: HTMLElement): HTMLElement[] =>
    Array.from(container.querySelectorAll<HTMLElement>('ul[data-sidebar="menu"]'));

  const listOf = (label: string) =>
    screen.getByText(label).closest<HTMLElement>('ul[data-sidebar="menu"]');

  test("consecutive leaves share one list, a section splits the runs", () => {
    const { container } = renderTree(runSchema);

    expect(menuLists(container)).toHaveLength(3);
    expect(listOf("One")).toBe(listOf("Two"));
    expect(listOf("Inside")).not.toBe(listOf("One"));
    expect(listOf("Three")).not.toBe(listOf("One"));
    expect(listOf("Three")).not.toBe(listOf("Inside"));
  });

  test("provider node sits in the same list as the leaf before it", () => {
    renderTree(runSchema);

    expect(listOf("Content")).toBe(listOf("Three"));
  });

  test("a run whose entries are all filtered out leaves no list behind", () => {
    const { container } = renderTree(runSchema);

    search("inside");

    expect(screen.queryByText("One")).toBeNull();
    const emptyLists = menuLists(container).filter((ul) => ul.childElementCount === 0);
    expect(emptyLists.length).toBeGreaterThan(0);
    expect(emptyLists.every((ul) => ul.className.includes("empty:hidden"))).toBe(true);
    expect(menuLists(container).filter((ul) => ul.childElementCount > 0)).toHaveLength(1);
  });
});

describe("NavTree plain section create button", () => {
  test("the plus in the group label leaves the tab order in the collapsed icon rail", () => {
    const createInGroup = {
      icon: "plus",
      label: "New in group",
      target: { featureId: "cms", action: "create", args: {} },
    } as const;
    const schema = schemaOf(
      [
        { id: "grp", label: "Group", order: 10, createAction: createInGroup },
        { id: "leaf", label: "Leaf", parent: "grp", screen: "leaf", order: 10 },
      ],
      listScreens("leaf"),
      "cms",
    );
    render(
      <ShellNavStyleProvider value="plain">
        <NavTree schema={schema} />
      </ShellNavStyleProvider>,
    );

    const plus = screen.getByRole("button", { name: "New in group" });
    expect(plus.closest('[data-sidebar="group-label"]')).not.toBeNull();
    expect(plus.className).toContain("group-data-[collapsible=icon]:hidden");
  });
});
