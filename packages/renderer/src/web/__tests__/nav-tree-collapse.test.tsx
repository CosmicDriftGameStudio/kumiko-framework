// NavTree containers: which of them collapse, what opens them again (route change, search) and what
// survives a remount; the active entry is scrolled into view.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useLayoutEffect } from "react";
import { clearNavCollapseState } from "../layout/nav-collapse-state.ts";
import {
  chevronOf,
  link,
  mountTree,
  navTree,
  schemaOf,
  search,
  shown,
  toggle,
  withSearch,
} from "./_nav-tree-stage.tsx";
import { renderWithSidebar, screen } from "./test-utils.tsx";

beforeEach(() => clearNavCollapseState());

const on = (screenId: string) => ({ route: { screenId } });

test("a section is a static label; a linked parent has a chevron that hides its children", () => {
  mountTree(
    schemaOf([
      { id: "data", label: "Data" },
      link("items", "Items", { parent: "data" }),
      link("active", "Active", { parent: "items" }),
      link("backlog", "Backlog", { parent: "items" }),
    ]),
  );
  expect(screen.getByText("Data").closest("button")).toBeNull();
  expect(shown("Items", "Active", "Backlog")).toEqual(["Items", "Active", "Backlog"]);

  expect(screen.getAllByRole("button", { name: /Expand|Collapse/ })).toEqual([chevronOf("Items")]);
  toggle("Items");
  expect(shown("Items", "Active", "Backlog")).toEqual(["Items"]);
});

const twoContainers = schemaOf([
  link("a-list", "AList"),
  link("a-child", "AChild", { parent: "a-list" }),
  link("a-child-two", "AChildTwo", { parent: "a-list" }),
  link("b-list", "BList"),
  link("b-child", "BChild", { parent: "b-list" }),
]);
const shownChildren = () => shown("AChild", "AChildTwo", "BChild");

describe("NavTree collapse state", () => {
  test("a container the user collapsed stays collapsed after a remount", () => {
    const first = mountTree(twoContainers);
    toggle("AList");
    expect(shownChildren()).toEqual(["BChild"]);
    first.unmount();
    mountTree(twoContainers);
    expect(shownChildren()).toEqual(["BChild"]);
  });

  test("navigating into a collapsed container opens only that container", () => {
    const view = mountTree(twoContainers, on("b-list"));
    toggle("AList");
    toggle("BList");
    expect(shownChildren()).toEqual([]);
    view.rerender(navTree(twoContainers, on("a-child")));
    expect(shownChildren()).toEqual(["AChild", "AChildTwo"]);
  });

  test("a remount on the same screen keeps its container collapsed, a screen change opens it", () => {
    const first = mountTree(twoContainers, on("a-child"));
    toggle("AList");
    expect(shownChildren()).toEqual(["BChild"]);
    first.unmount();
    const second = mountTree(twoContainers, on("a-child"));
    expect(shownChildren()).toEqual(["BChild"]);
    second.rerender(navTree(twoContainers, on("a-child-two")));
    expect(shownChildren()).toEqual(["AChild", "AChildTwo", "BChild"]);
  });

  test("the search opens everything temporarily, clearing it restores the state", () => {
    mountTree(withSearch(twoContainers));
    toggle("AList");
    search("AChild");
    expect(shown("AChild")).toEqual(["AChild"]);
    search("");
    expect(shownChildren()).toEqual(["BChild"]);
  });
});

describe("NavTree scrolls the active entry into view", () => {
  let scrolled: unknown[] = [];
  const original = Element.prototype.scrollIntoView;
  beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
      scrolled.push([this.querySelector("span[title]")?.getAttribute("title"), options]);
    };
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });
  const nearest = { block: "nearest" };

  test("on mount, also when the entry sits in a container the user collapsed", () => {
    const first = mountTree(twoContainers);
    toggle("BList");
    first.unmount();
    mountTree(twoContainers, on("b-child"));
    expect(scrolled).toEqual([["BChild", nearest]]);
  });

  test("on a route change, and not again when the user collapses another container", () => {
    const view = mountTree(twoContainers, on("a-child"));
    view.rerender(navTree(twoContainers, on("b-child")));
    toggle("AList");
    expect(scrolled).toEqual([
      ["AChild", nearest],
      ["BChild", nearest],
    ]);
  });
});

/** Group "Area" holds CompanyEntry; OtherEntry stands outside. */
const areaSchema = (options: { collapsible?: true; collapsedByDefault?: true } = {}) =>
  schemaOf([
    { id: "area", label: "Area", icon: "building", ...options },
    link("company", "CompanyEntry", { parent: "area" }),
    link("other", "OtherEntry"),
  ]);
const isGroupOpen = () => shown("CompanyEntry").length === 1;

describe.each(["plain", "default"] as const)("NavTree collapsible group, %s shell", (shell) => {
  const schema = areaSchema({ collapsible: true });
  const outside = { ...on("other"), shell };

  test("is a row with icon and chevron that opens and closes", () => {
    mountTree(schema, outside);
    expect(chevronOf("Area").querySelector("svg")).not.toBeNull();
    expect(isGroupOpen()).toBe(true);
    toggle("Area");
    expect(isGroupOpen()).toBe(false);
    toggle("Area");
    expect(isGroupOpen()).toBe(true);
  });

  test("opens when the route changes into it", () => {
    const view = mountTree(schema, outside);
    toggle("Area");
    expect(isGroupOpen()).toBe(false);
    view.rerender(navTree(schema, { ...on("company"), shell }));
    expect(isGroupOpen()).toBe(true);
  });

  test("the search shows a match inside the closed group", () => {
    mountTree(withSearch(schema), outside);
    toggle("Area");
    search("CompanyEntry");
    expect(isGroupOpen()).toBe(true);
  });
});

test("without `collapsible` a top-level group stays a static, open heading", () => {
  mountTree(areaSchema());
  expect(screen.getByText("Area").closest("button")).toBeNull();
  expect(isGroupOpen()).toBe(true);
});

// Layout effects run in the first commit, before any passive effect could close the group.
function FirstCommitProbe({ seen }: { readonly seen: boolean[] }): null {
  useLayoutEffect(() => {
    seen.push(isGroupOpen());
  }, [seen]);
  return null;
}

describe("NavTree collapsedByDefault", () => {
  const schema = areaSchema({ collapsible: true, collapsedByDefault: true });

  test("starts closed while another screen is active, already in the first commit", () => {
    const openInFirstCommit: boolean[] = [];
    renderWithSidebar(
      <>
        {navTree(schema, on("other"))}
        <FirstCommitProbe seen={openInFirstCommit} />
      </>,
    );
    expect(openInFirstCommit).toEqual([false]);
    expect(isGroupOpen()).toBe(false);
  });

  test("starts open when the active screen is inside the group", () => {
    mountTree(schema, on("company"));
    expect(isGroupOpen()).toBe(true);
  });

  test("the user's open state wins over the default after a remount", () => {
    const first = mountTree(schema, on("other"));
    toggle("Area");
    expect(isGroupOpen()).toBe(true);
    first.unmount();
    mountTree(schema, on("other"));
    expect(isGroupOpen()).toBe(true);
  });

  describe("with blocked sessionStorage", () => {
    const original = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    beforeEach(() => {
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get() {
          throw new Error("storage blocked");
        },
      });
    });
    afterEach(() => {
      if (original !== undefined) Object.defineProperty(window, "sessionStorage", original);
    });

    test("a group the user opened stays open across route changes", () => {
      const view = mountTree(schema, on("other"));
      expect(isGroupOpen()).toBe(false);
      toggle("Area");
      expect(isGroupOpen()).toBe(true);
      view.rerender(navTree(schema, on("company")));
      view.rerender(navTree(schema, on("other")));
      expect(isGroupOpen()).toBe(true);
    });
  });
});
