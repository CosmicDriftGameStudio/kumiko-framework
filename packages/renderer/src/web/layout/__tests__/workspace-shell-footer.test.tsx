import { beforeEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { type AppSchema, type FeatureSchema, type NavApi, NavProvider } from "../../../index.ts";
import { fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { resolveDefaultId, WorkspaceShell } from "../workspace-shell.tsx";

const feature = {
  featureName: "app",
  entities: {},
  screens: [
    { id: "inbox", type: "entityList", entity: "x", columns: [] },
    { id: "company", type: "entityList", entity: "x", columns: [] },
  ],
  navs: [
    { id: "inbox", label: "Posteingang", screen: "inbox", order: 10 },
    { id: "company", label: "Firma", screen: "company", order: 10 },
  ],
} as FeatureSchema;

const work = {
  definition: { id: "work", label: "Arbeit", default: true },
  navMembers: ["app:nav:inbox"],
};
const settings = {
  definition: {
    id: "settings",
    label: "Einstellungen",
    icon: "settings",
    placement: "sidebar-footer" as const,
  },
  navMembers: ["app:nav:company"],
};
const app: AppSchema = { features: [feature], workspaces: [work, settings] };

function renderAt(workspaceId: string, workspaces = app): { navigated: unknown[] } {
  const navigated: unknown[] = [];
  const nav: NavApi = {
    route: { workspaceId, screenId: workspaceId === "work" ? "inbox" : "company" },
    navigate: (target) => {
      navigated.push(target);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  const tree: ReactNode = (
    <NavProvider value={nav}>
      <WorkspaceShell
        brand={<span>Brand</span>}
        schema={workspaces}
        user={{ id: "u", roles: ["User"] }}
      >
        <span>Body</span>
      </WorkspaceShell>
    </NavProvider>
  );
  render(tree);
  return { navigated };
}

describe("WorkspaceShell sidebar-footer workspace", () => {
  beforeEach(() => window.localStorage.clear());

  test("shows a footer entry instead of a dropdown, and it opens the workspace's first screen", () => {
    const { navigated } = renderAt("work");
    expect(screen.queryByTestId("workspace-switcher-trigger")).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to work" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen" }));
    expect(navigated).toEqual([{ workspaceId: "settings", screenId: "company" }]);
  });

  test("inside it the sidebar has the heading and a back link to the default workspace, no footer entry", () => {
    const { navigated } = renderAt("settings");
    expect(screen.getByRole("heading", { name: "Einstellungen" }).textContent).toBe(
      "Einstellungen",
    );
    expect(screen.queryByRole("button", { name: "Einstellungen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to work" }));
    expect(navigated).toEqual([{ workspaceId: "work", screenId: "inbox" }]);
  });

  test("the back link stays visible in the icon rail with a tooltip label, only the heading hides", () => {
    renderAt("settings");
    const back = screen.getByRole("button", { name: "Back to work" });
    expect(
      back.closest('[data-kumiko-layout="workspace-back-header"]')?.className ?? "",
    ).not.toContain("collapsible=icon]:hidden");
    expect(screen.getByRole("heading", { name: "Einstellungen" }).className).toContain(
      "group-data-[collapsible=icon]:hidden",
    );
  });

  test("a user who may not see the workspace gets no entry", () => {
    const restricted: AppSchema = {
      ...app,
      workspaces: [
        work,
        { ...settings, definition: { ...settings.definition, access: { roles: ["Admin"] } } },
      ],
    };
    renderAt("work", restricted);
    expect(screen.queryByRole("button", { name: "Einstellungen" })).toBeNull();
  });

  test("the default fallback never picks a footer workspace", () => {
    expect(
      resolveDefaultId(
        [settings, { ...work, definition: { id: "work", label: "Arbeit" } }],
        undefined,
      ),
    ).toBe("work");
  });
});

describe("WorkspaceShell footer entry icon", () => {
  test("shows its icon in the plain nav style too", () => {
    window.localStorage.clear();
    const nav: NavApi = {
      route: { workspaceId: "work", screenId: "inbox" },
      navigate: () => {},
      replace: () => {},
      hrefFor: () => "",
      searchParams: {},
      setSearchParams: () => {},
    };
    render(
      <NavProvider value={nav}>
        <WorkspaceShell brand={<span>Brand</span>} schema={app} navStyle="plain">
          <span>Body</span>
        </WorkspaceShell>
      </NavProvider>,
    );
    const icon = screen.getByRole("button", { name: "Einstellungen" }).querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon?.classList.contains("hidden")).toBe(false);
  });
});
