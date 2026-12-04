import { beforeEach, describe, expect, test } from "bun:test";
import { type AppSchema, type FeatureSchema, type NavApi, NavProvider } from "../../../index.ts";
import { render, screen } from "../../__tests__/test-utils.tsx";
import {
  LAST_WORK_SCREEN_STORAGE_KEY,
  useActiveScreenId,
  useLastWorkScreenId,
} from "../active-screen.tsx";
import { WorkspaceShell } from "../workspace-shell.tsx";

const feature = {
  featureName: "app",
  entities: {},
  screens: [
    { id: "inbox", type: "entityList", entity: "x", columns: [] },
    { id: "orders", type: "entityList", entity: "x", columns: [] },
    { id: "company", type: "entityList", entity: "x", columns: [] },
  ],
  navs: [
    { id: "inbox", label: "Inbox", screen: "inbox", order: 10 },
    { id: "orders", label: "Orders", screen: "orders", order: 20 },
    { id: "company", label: "Company", screen: "company", order: 10 },
  ],
} as FeatureSchema;

const app: AppSchema = {
  features: [feature],
  workspaces: [
    {
      definition: { id: "work", label: "Work", default: true },
      navMembers: ["app:nav:inbox", "app:nav:orders"],
    },
    {
      definition: { id: "settings", label: "Settings", placement: "sidebar-footer" as const },
      navMembers: ["app:nav:company"],
    },
  ],
};

function Probe() {
  return (
    <>
      <span data-testid="active">{useActiveScreenId() ?? "-"}</span>
      <span data-testid="last">{useLastWorkScreenId() ?? "-"}</span>
    </>
  );
}

function shellAt(workspaceId: string, screenId: string) {
  const nav: NavApi = {
    route: { workspaceId, screenId },
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  return (
    <NavProvider value={nav}>
      <WorkspaceShell brand={<span>Brand</span>} schema={app} user={{ id: "u", roles: ["User"] }}>
        <Probe />
      </WorkspaceShell>
    </NavProvider>
  );
}

describe("useActiveScreenId / useLastWorkScreenId", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  test("the active id is the qualified name of the shown screen and follows the route", () => {
    const view = render(shellAt("work", "inbox"));
    expect(screen.getByTestId("active").textContent).toBe("app:screen:inbox");
    view.rerender(shellAt("work", "orders"));
    expect(screen.getByTestId("active").textContent).toBe("app:screen:orders");
  });

  test("the last work screen survives a switch into a sidebar-footer workspace", () => {
    const view = render(shellAt("work", "orders"));
    expect(screen.getByTestId("last").textContent).toBe("app:screen:orders");
    view.rerender(shellAt("settings", "company"));
    expect(screen.getByTestId("active").textContent).toBe("app:screen:company");
    expect(screen.getByTestId("last").textContent).toBe("app:screen:orders");
  });

  test("the last work screen is persisted in sessionStorage and read again after a reload", () => {
    const first = render(shellAt("work", "inbox"));
    expect(window.sessionStorage.getItem(LAST_WORK_SCREEN_STORAGE_KEY)).toBe("app:screen:inbox");
    first.unmount();
    render(shellAt("settings", "company"));
    expect(screen.getByTestId("last").textContent).toBe("app:screen:inbox");
  });

  test("a footer workspace alone does not become the last work screen", () => {
    render(shellAt("settings", "company"));
    expect(screen.getByTestId("last").textContent).toBe("-");
    expect(window.sessionStorage.getItem(LAST_WORK_SCREEN_STORAGE_KEY)).toBeNull();
  });
});
