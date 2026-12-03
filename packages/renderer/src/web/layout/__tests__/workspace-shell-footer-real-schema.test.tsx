import { beforeEach, describe, expect, test } from "bun:test";
import {
  buildAppSchema,
  createRegistry,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { type AppSchema, type NavApi, NavProvider } from "../../../index.ts";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { WorkspaceShell } from "../workspace-shell.tsx";

const feature = defineFeature("shell", (r) => {
  r.screen({ id: "home", type: "entityList", entity: "thing", columns: ["label"] });
  r.screen({ id: "company", type: "entityList", entity: "thing", columns: ["label"] });
  r.entity({
    name: "thing",
    fields: { label: { type: "text", allowPlaintext: "test fixture value, not personal data" } },
  });
  r.nav({ id: "home", label: "Home", screen: "home" });
  r.nav({ id: "company", label: "Firma", screen: "company" });
  r.workspace({ id: "work", label: "Arbeit", default: true, nav: ["shell:nav:home"] });
  r.workspace({
    id: "settings",
    label: "Einstellungen",
    icon: "settings",
    placement: "sidebar-footer",
    nav: ["shell:nav:company"],
  });
});

describe("sidebar-footer workspace through the built schema", () => {
  beforeEach(() => window.localStorage.clear());

  test("placement and icon survive buildAppSchema and JSON, and the footer entry draws its icon", () => {
    const built = buildAppSchema(createRegistry([feature]));
    const app: AppSchema = JSON.parse(JSON.stringify(built));
    const definition = app.workspaces?.find((ws) => ws.definition.id === "settings")?.definition;
    expect(definition?.placement).toBe("sidebar-footer");
    expect(definition?.icon).toBe("settings");

    const nav: NavApi = {
      route: { workspaceId: "work", screenId: "home" },
      navigate: () => {},
      replace: () => {},
      hrefFor: () => "",
      searchParams: {},
      setSearchParams: () => {},
    };
    render(
      <NavProvider value={nav}>
        <WorkspaceShell
          brand={<span>Brand</span>}
          schema={app}
          navStyle="plain"
          navIcons="top-level"
        >
          <span>Body</span>
        </WorkspaceShell>
      </NavProvider>,
    );
    expect(
      screen.getByRole("button", { name: "Einstellungen" }).querySelector("svg"),
    ).not.toBeNull();
  });
});
