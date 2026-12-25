// NavTree draws the sidebar navigation from the schema: which entries a role sees, labels, icons,
// badges, the active marker, search, and how entries are grouped into lists.
import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import type { NavIconKey } from "@cosmicdrift/kumiko-framework/engine";
import { DispatcherProvider } from "../../index.ts";
import {
  entityList,
  link,
  mountTree,
  type Navs,
  navTree,
  type Screens,
  schemaOf,
  search,
  shown,
  withSearch,
} from "./_nav-tree-stage.tsx";
import { createMockDispatcher, renderWithSidebar, screen } from "./test-utils.tsx";

// Regression: DefaultAppShell did not pass the user prop through, so every role-gated entry was
// hidden, the same as for an anonymous user.
describe("NavTree role-gating", () => {
  const schema = schemaOf([
    link("public", "Public"),
    link("admin", "Admin", { access: { roles: ["Admin"] } }),
    link("sysadmin", "Sysadmin", { access: { roles: ["SystemAdmin"] } }),
  ]);

  test.each([
    ["SystemAdmin and User", ["SystemAdmin", "User"], ["Public", "Sysadmin"]],
    ["Admin", ["Admin"], ["Public", "Admin"]],
    ["no user prop (anonymous)", undefined, ["Public"]],
    ["overlapping roles", ["Admin", "SystemAdmin", "User"], ["Public", "Admin", "Sysadmin"]],
  ])("%s sees exactly its entries", (_name, roles, visible) => {
    mountTree(schema, roles && { user: { id: "u1", roles } });
    expect(shown("Public", "Admin", "Sysadmin")).toEqual(visible);
  });
});

test("every nav label carries itself as title, so truncated entries are readable", () => {
  mountTree(
    schemaOf([
      { id: "section", label: "Section" },
      link("top", "Linked parent", { parent: "section" }),
      link("child", "Child screen", { parent: "top" }),
      { id: "group", label: "Nested group without a screen", parent: "top" },
      link("grandchild", "Grandchild", { parent: "group" }),
    ]),
  );
  // "Section" is a static section heading, not a nav entry span.
  const labels = ["Linked parent", "Child screen", "Nested group without a screen", "Grandchild"];
  expect(labels.map((label) => screen.getByText(label).getAttribute("title"))).toEqual(labels);
});

describe("NavTree icons", () => {
  let warn: Mock<typeof console.warn>;
  beforeEach(() => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  // Lucide tags every <svg> with `lucide-<slug>`: a NAV_ICONS entry pointing at the wrong component
  // shows. These keys have a slug of another name.
  const SLUGS: Readonly<Record<string, string>> = {
    dashboard: "layout-dashboard",
    key: "key-round",
    share: "share-2",
  };
  const iconClasses = (container: HTMLElement) =>
    [...container.querySelectorAll("svg:not(.lucide-drawn-search)")].map((svg) =>
      svg.getAttribute("class"),
    );

  // server/mail/rocket come from ConfigKey mask.icon, download/upload from feature navs: a missing
  // NAV_ICONS entry renders the nav blank.
  test.each<[NavIconKey[]]>([
    [["dashboard"]],
    [["layers", "building"]],
    [["tag", "key"]],
    [["server", "mail", "download", "upload", "rocket"]],
    [["palette", "link", "share"]],
    [["send", "shield-check", "gauge"]],
  ])("%p resolve to their Lucide icons without a warning", (icons) => {
    const { container } = mountTree(schemaOf(icons.map((icon) => link(icon, icon, { icon }))));
    expect(iconClasses(container)).toEqual(
      icons.map((icon) => expect.stringContaining(`lucide-${SLUGS[icon] ?? icon}`)),
    );
    expect(warn).not.toHaveBeenCalled();
  });

  test("an entry without an icon is only its label, no placeholder dot and no warning", () => {
    const { container } = mountTree(schemaOf([link("plain", "Plain")]));
    screen.getByText("Plain");
    expect(iconClasses(container)).toEqual([]);
    expect(container.querySelector(".rounded-full")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  test("an unknown icon key falls back to plain text and warns", () => {
    // Deliberately unregistered: asserts the runtime fallback, not the NavIconKey type.
    const icon = "does-not-exist" as NavIconKey;
    const { container } = mountTree(schemaOf([link("x", "X", { icon })]));
    expect(iconClasses(container)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Nav entry "cms:nav:x" references icon "does-not-exist"'),
    );
  });
});

// The app supplies a ReactNode per bare nav id (last segment of the qualified name).
describe("NavTree navBadges", () => {
  const schema = schemaOf([link("tarif", "Tarif & Limits"), link("plain", "Plain")]);
  // Without an icon the first letter precedes the label, for the collapsed rail.
  const rowText = (label: string) => screen.getByText(label).closest("li")?.textContent;

  test("a badge appears in the entry with its nav id only, pushed to the right", () => {
    mountTree(schema, { navBadges: new Map([["tarif", <span>Pro</span>]]) });
    expect(rowText("Tarif & Limits")).toBe("TTarif & LimitsPro");
    expect(rowText("Plain")).toBe("PPlain");
    expect(screen.getByText("Pro").parentElement?.className).toContain("ml-auto");
  });

  test.each([
    ["no badges", undefined],
    ["a badge for an unknown id", new Map([["does-not-exist", <span>Pro</span>]])],
  ])("%s: entries render plainly", (_name, navBadges) => {
    mountTree(schema, { navBadges });
    expect(rowText("Tarif & Limits")).toBe("TTarif & Limits");
    expect(shown("Pro")).toEqual([]);
  });
});

describe("NavTree count badge", () => {
  const badge = { query: "cms:query:open-count", field: "open" };

  const area = { id: "area", label: "Area" };
  const heading = { id: "sub", label: "SubHeading", parent: "area", display: "heading" } as const;

  function mountCounted(navs: Navs, open?: number) {
    const query = async () => ({ isSuccess: true as const, data: { open } });
    renderWithSidebar(
      <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
        {navTree(schemaOf(navs), { route: { screenId: "inbox" } })}
      </DispatcherProvider>,
    );
  }

  test.each<[string, Navs, number, string]>([
    ["a linked entry", [link("inbox", "Inbox", { badge })], 3, "Inbox"],
    [
      "a heading row",
      [area, { ...heading, badge }, link("child", "ChildEntry", { parent: "sub" })],
      2,
      "SubHeading",
    ],
  ])("%s shows a number above 0", async (_name, navs, open, label) => {
    mountCounted(navs, open);
    const count = await screen.findByText(String(open));
    expect(count.closest("li")?.textContent).toContain(label);
  });

  test("a group row shows the number", async () => {
    mountCounted([{ ...area, badge }, link("child", "ChildEntry", { parent: "area" })], 4);
    expect((await screen.findByText("4")).textContent).toBe("4");
  });

  test("0 shows nothing", async () => {
    mountCounted([link("inbox", "Inbox", { badge })], 0);
    await screen.findByText("Inbox");
    expect(shown("0")).toEqual([]);
  });

  test("a heading below the top level is a non-clickable label with visible children", () => {
    mountCounted([area, heading, link("child", "ChildEntry", { parent: "sub" })]);
    const row = screen.getByText("SubHeading");
    expect(row.tagName).toBe("LI");
    expect(row.querySelector("button")).toBeNull();
    expect(row.nextElementSibling?.textContent).toContain("ChildEntry");
  });
});

describe("NavTree active marker", () => {
  const userList = entityList("user-list", "profile");
  const userEdit = (entity: string, listScreenId?: string): Screens[number] => ({
    id: "user-edit",
    type: "entityEdit",
    entity,
    ...(listScreenId !== undefined && { listScreenId }),
    layout: { sections: [{ fields: [] }] },
  });
  const users = link("user-list", "Users");
  const editUser = link("user-edit", "Edit User");
  const onEdit = { screenId: "user-edit" };

  const marker = (label: string) => {
    const anchor = screen.getByText(label).closest("a");
    return [anchor?.getAttribute("data-active"), anchor?.getAttribute("aria-current")];
  };
  const INACTIVE = ["false", null];
  /** The entry stands for a screen below it, so it is not itself the current page. */
  const PARENT_ACTIVE = ["true", null];

  test("a screen without its own entry highlights its list, without aria-current", () => {
    // A different entity than "user-list": only the explicit listScreenId may resolve this.
    const schema = schemaOf([users], [userList, userEdit("user-detail", "user-list")]);
    mountTree(schema, { route: onEdit });
    expect(marker("Users")).toEqual(PARENT_ACTIVE);
  });

  test("a screen with its own entry marks itself and keeps aria-current=page", () => {
    mountTree(schemaOf([users, editUser], [userList, userEdit("profile")]), { route: onEdit });
    expect(marker("Edit User")).toStrictEqual(["true", "page"]);
    expect(marker("Users")).toEqual(INACTIVE);
  });

  test("editing an existing record marks the list, not the edit screen's own entry", () => {
    const schema = schemaOf([users, editUser], [userList, userEdit("profile", "user-list")]);
    mountTree(schema, { route: { ...onEdit, entityId: "u1" } });
    expect(marker("Users")).toEqual(PARENT_ACTIVE);
    expect(marker("Edit User")).toEqual(INACTIVE);
  });

  test("explicit listScreenId on an actionForm beats the rowAction heuristic", () => {
    const approve = {
      kind: "navigate",
      id: "approve",
      label: "kumiko.actions.view",
      screen: "approve",
      entityId: "id",
    } as const;
    const invoices = { type: "entityList", entity: "invoice", columns: [] } as const;
    const screens: Screens = [
      { ...invoices, id: "invoices", rowActions: [approve] },
      { ...invoices, id: "archive" },
      {
        id: "approve",
        type: "actionForm",
        handler: "cms:write:invoice:approve",
        listScreenId: "archive",
        fields: { notes: { type: "text" } },
        layout: { sections: [{ fields: ["notes"] }] },
      },
    ];
    const schema = schemaOf([link("invoices", "Invoices"), link("archive", "Archive")], screens);
    mountTree(schema, { route: { screenId: "approve" } });
    expect(marker("Archive")).toEqual(PARENT_ACTIVE);
    expect(marker("Invoices")).toEqual(INACTIVE);
  });
});

describe("NavTree search field", () => {
  const schema = schemaOf([
    { id: "data", label: "Data" },
    link("items", "Items", { parent: "data" }),
    link("active", "Active", { parent: "items" }),
    link("backlog", "Backlog", { parent: "items" }),
  ]);
  const all = ["Data", "Items", "Active", "Backlog"];

  test("keeps matches with their ancestors; no match clears the tree; '' restores it", () => {
    mountTree(withSearch(schema));
    search("active");
    expect(shown(...all)).toEqual(["Data", "Items", "Active"]);
    search("zzz-nothing");
    expect(shown(...all)).toEqual([]);
    search("");
    expect(shown(...all)).toEqual(all);
  });
});

test("entries folded away by default do not bring the search field", () => {
  const inside = Array.from({ length: 9 }, (_, index) =>
    link(`inside-${index}`, `Inside ${index}`, { parent: "settings" }),
  );
  const group = { id: "settings", label: "Settings", collapsible: true } as const;

  const searchField = () => screen.queryByRole("textbox", { name: "Search navigation…" });

  const folded = mountTree(schemaOf([{ ...group, collapsedByDefault: true }, ...inside]));
  expect(searchField()).toBeNull();
  folded.unmount();

  mountTree(schemaOf([group, ...inside]));
  expect(searchField()).not.toBeNull();
});

test("the search field stays while its filter hides entries of a menu that got short", () => {
  const short = schemaOf([link("apex", "Apex")]);
  const view = mountTree(withSearch(short));
  search("zzz");
  view.rerender(navTree(short));
  search("");
  expect(shown("Apex")).toEqual(["Apex"]);
});

describe("NavTree top-level runs", () => {
  const schema = schemaOf([
    link("one", "One"),
    link("two", "Two"),
    { id: "section", label: "Section" },
    link("inside", "Inside", { parent: "section" }),
    link("three", "Three"),
    { id: "content", label: "Content", provider: true },
  ]);
  const lists = (container: HTMLElement) => [
    ...container.querySelectorAll<HTMLElement>('ul[data-sidebar="menu"]'),
  ];

  test("consecutive entries share one list, a section splits the runs", () => {
    const { container } = mountTree(schema);
    const listOf = (label: string) =>
      lists(container).findIndex((list) => list.contains(screen.getByText(label)));
    expect(lists(container)).toHaveLength(3);
    // "Content" is a provider node and sits with the leaf before it.
    expect(["One", "Two", "Inside", "Three", "Content"].map(listOf)).toEqual([0, 0, 1, 2, 2]);
  });

  test("a run whose entries are all filtered out leaves no visible list behind", () => {
    const { container } = mountTree(schema);
    search("inside");
    expect(shown("One")).toEqual([]);
    const isEmpty = (list: HTMLElement) => list.childElementCount === 0;
    const hidesWhenEmpty = (list: HTMLElement) => list.className.includes("empty:hidden");
    const emptyLists = lists(container).filter(isEmpty);
    expect(emptyLists.length).toBeGreaterThan(0);
    expect(emptyLists.every(hidesWhenEmpty)).toBe(true);
    expect(lists(container).length - emptyLists.length).toBe(1);
  });
});

test("a plain section's create button leaves the tab order in the collapsed icon rail", () => {
  const target = { featureId: "cms", action: "create", args: {} };
  const createAction = { icon: "plus", label: "New in group", target } as const;
  const group = { id: "group", label: "Group", createAction };
  mountTree(schemaOf([group, link("leaf", "Leaf", { parent: "group" })]), { shell: "plain" });
  const plus = screen.getByRole("button", { name: "New in group" });
  expect(plus.closest('[data-sidebar="group-label"]')).not.toBeNull();
  expect(plus.className).toContain("group-data-[collapsible=icon]:hidden");
});
