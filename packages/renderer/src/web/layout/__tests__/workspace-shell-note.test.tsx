import { describe, expect, test } from "bun:test";
import { type AppSchema, type FeatureSchema, type NavApi, NavProvider } from "../../../index.ts";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { WorkspaceShell } from "../workspace-shell.tsx";

const feature: FeatureSchema = {
  featureName: "app",
  entities: {},
  screens: [{ id: "company", type: "entityList", entity: "x", columns: [] }],
  navs: [{ id: "company", label: "Firma", screen: "company", order: 10 }],
};

const settings = {
  definition: {
    id: "settings",
    label: "Einstellungen",
    default: true,
    note: {
      label: "Die Verwaltung pflegt Firmendaten.",
      roles: ["Clerk"],
      hiddenForRoles: ["Admin"],
    },
  },
  navMembers: ["app:nav:company"],
};
const app: AppSchema = { features: [feature], workspaces: [settings] };

function renderWithRoles(roles: readonly string[]): void {
  const nav: NavApi = {
    route: { workspaceId: "settings", screenId: "company" },
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  render(
    <NavProvider value={nav}>
      <WorkspaceShell brand={<span>Brand</span>} schema={app} user={{ id: "u", roles }}>
        <span>Body</span>
      </WorkspaceShell>
    </NavProvider>,
  );
}

describe("workspace note", () => {
  test("shows below the nav for a user holding one of the note's roles", () => {
    renderWithRoles(["Clerk"]);
    screen.getByText("Die Verwaltung pflegt Firmendaten.");
  });

  test("is absent when the user also holds a hiddenForRoles role", () => {
    renderWithRoles(["Clerk", "Admin"]);
    expect(screen.queryByText("Die Verwaltung pflegt Firmendaten.")).toBeNull();
  });

  test("is absent for a user without those roles", () => {
    renderWithRoles(["Other"]);
    expect(screen.queryByText("Die Verwaltung pflegt Firmendaten.")).toBeNull();
  });
});
