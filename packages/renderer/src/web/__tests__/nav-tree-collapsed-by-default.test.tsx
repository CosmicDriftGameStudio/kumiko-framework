// NavTree: a collapsible group with `collapsedByDefault` starts closed unless the active screen is inside it.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useLayoutEffect } from "react";
import type { FeatureSchema, NavApi } from "../../index.ts";
import { NavProvider } from "../../index.ts";
import { clearNavCollapseState } from "../layout/nav-collapse-state.ts";
import { NavTree } from "../layout/nav-tree.tsx";
import { fireEvent, renderWithSidebar as render, screen } from "./test-utils.tsx";

function navWithRoute(screenId: string): NavApi {
  return {
    route: { screenId },
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
}

const schema: FeatureSchema = {
  featureName: "settings",
  entities: {},
  screens: [
    { id: "company", type: "entityList", entity: "x", columns: [] },
    { id: "other", type: "entityList", entity: "x", columns: [] },
  ],
  navs: [
    {
      id: "area",
      label: "Area",
      icon: "building",
      order: 10,
      collapsible: true,
      collapsedByDefault: true,
    },
    { id: "company", label: "CompanyEntry", parent: "area", screen: "company", order: 10 },
    { id: "other", label: "OtherEntry", screen: "other", order: 20 },
  ],
};

function tree(route: string) {
  return (
    <NavProvider value={navWithRoute(route)}>
      <NavTree schema={schema} />
    </NavProvider>
  );
}

function chevronOf(label: string): HTMLButtonElement {
  const button = screen.getByText(label).closest("li")?.querySelector("button[aria-expanded]");
  if (!(button instanceof HTMLButtonElement)) throw new Error(`no chevron for ${label}`);
  return button;
}

// Layout effects run in the first commit, before any passive effect could close the group.
function FirstCommitProbe({ seen }: { readonly seen: boolean[] }): null {
  useLayoutEffect(() => {
    seen.push(document.body.textContent?.includes("CompanyEntry") === true);
  }, [seen]);
  return null;
}

describe("NavTree collapsedByDefault", () => {
  beforeEach(() => clearNavCollapseState());

  test("starts closed while another screen is active", () => {
    render(tree("other"));
    expect(screen.queryByText("CompanyEntry")).toBeNull();
  });

  test("the very first commit already shows the group closed, no flash before an effect", () => {
    const seenInFirstCommit: boolean[] = [];
    render(
      <>
        {tree("other")}
        <FirstCommitProbe seen={seenInFirstCommit} />
      </>,
    );
    expect(seenInFirstCommit).toEqual([false]);
  });

  test("starts open when the active screen is inside the group", () => {
    render(tree("company"));
    screen.getByText("CompanyEntry");
  });

  test("the user's open state wins over the default after a remount", () => {
    const first = render(tree("other"));
    fireEvent.click(chevronOf("Area"));
    screen.getByText("CompanyEntry");
    first.unmount();
    render(tree("other"));
    screen.getByText("CompanyEntry");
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
      const view = render(tree("other"));
      expect(screen.queryByText("CompanyEntry")).toBeNull();
      fireEvent.click(chevronOf("Area"));
      screen.getByText("CompanyEntry");
      view.rerender(tree("company"));
      view.rerender(tree("other"));
      screen.getByText("CompanyEntry");
    });
  });
});
