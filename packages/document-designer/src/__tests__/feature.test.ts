import { describe, expect, test } from "bun:test";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createRegistry, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createDocumentDesignerFeature } from "../feature.ts";
import { documentDesignerClient } from "../web/client-plugin.tsx";
import {
  CREATE_VARIANT_SCREEN_ID,
  DocumentDesignerCells,
  LAYOUT_EDITOR_SCREEN_ID,
  PDF_TEMPLATE_EDITOR_SCREEN_ID,
  PLATFORM_LAYOUT_EDITOR_SCREEN_ID,
  TEMPLATE_EDITOR_SCREENS,
} from "../web/constants.ts";

const features = [createTemplateResolverFeature(), createDocumentDesignerFeature()];

describe("document-designer feature", () => {
  test("boots next to template-resolver and fails without it", () => {
    expect(() => validateBoot(features)).not.toThrow();
    expect(() => validateBoot([createDocumentDesignerFeature()])).toThrow();
  });

  test("the tenant screens and navs are SystemAdmin only by default and follow the access option", () => {
    const tenantRules = (registry: ReturnType<typeof createRegistry>) =>
      [
        registry.getScreen("document-designer:screen:templates")?.access,
        registry.getNav("document-designer:nav:templates")?.access,
        registry.getScreen("document-designer:screen:layout-editor")?.access,
        registry.getScreen("document-designer:screen:mail-editor")?.access,
        registry.getScreen(`document-designer:screen:${PDF_TEMPLATE_EDITOR_SCREEN_ID}`)?.access,
      ].map((rule) => (rule !== undefined && "roles" in rule ? rule.roles : undefined));
    expect(
      tenantRules(createRegistry(features)).every((r) => r?.length === 1 && r[0] === "SystemAdmin"),
    ).toBe(true);
    const opened = createRegistry([
      createTemplateResolverFeature(),
      createDocumentDesignerFeature({ access: { roles: ["TenantAdmin"] } }),
    ]);
    for (const roles of tenantRules(opened)) expect(roles).toEqual(["SystemAdmin", "TenantAdmin"]);
    expect(opened.getScreen("document-designer:screen:platform-templates")?.access).toEqual({
      roles: ["SystemAdmin"],
    });
  });

  test("the platform overview is system-admin only", () => {
    const registry = createRegistry(features);
    expect(registry.getScreen("document-designer:screen:platform-templates")?.access).toEqual({
      roles: ["SystemAdmin"],
    });
    expect(registry.getNav("document-designer:nav:templates")?.screen).toBe(
      "document-designer:screen:templates",
    );
    expect(registry.getNav("document-designer:nav:platform-templates")?.screen).toBe(
      "document-designer:screen:platform-templates",
    );
  });

  test("only the platform overview has the customised-by column", () => {
    const registry = createRegistry(features);
    const columnFields = (id: string): string[] => {
      const screen = registry.getScreen(id);
      if (screen?.type !== "projectionList") throw new Error(`${id} is not a projectionList`);
      return screen.columns.map((column) => (typeof column === "string" ? column : column.field));
    };
    expect(columnFields("document-designer:screen:templates")).not.toContain("overriddenBy");
    expect(columnFields("document-designer:screen:platform-templates")).toContain("overriddenBy");
  });

  test("mail, PDF and layout rows get an edit action with slug and kind", () => {
    const registry = createRegistry(features);
    const screen = registry.getScreen("document-designer:screen:templates");
    if (screen?.type !== "projectionList") throw new Error("not a projectionList");
    const navigate = (screen.rowActions ?? []).filter((action) => action.kind === "navigate");
    expect(navigate.map((action) => [action.id, action.screen])).toEqual([
      ["edit-mail", TEMPLATE_EDITOR_SCREENS.mail],
      ["edit-document-pdf", TEMPLATE_EDITOR_SCREENS["document-pdf"]],
      ["edit-mail-layout", TEMPLATE_EDITOR_SCREENS["mail-layout"]],
      ["edit-pdf-layout", TEMPLATE_EDITOR_SCREENS["pdf-layout"]],
    ]);
  });

  test("layout rows open the system editor from the platform overview and the tenant editor from the tenant overview", () => {
    const registry = createRegistry(features);
    const targetOf = (screenId: string, actionId: string): string | undefined => {
      const screen = registry.getScreen(screenId);
      if (screen?.type !== "projectionList") throw new Error("not a projectionList");
      const action = (screen.rowActions ?? []).find((candidate) => candidate.id === actionId);
      return action?.kind === "navigate" ? action.screen : undefined;
    };
    for (const actionId of ["edit-mail-layout", "edit-pdf-layout"]) {
      expect(targetOf("document-designer:screen:templates", actionId)).toBe(
        LAYOUT_EDITOR_SCREEN_ID,
      );
      expect(targetOf("document-designer:screen:platform-templates", actionId)).toBe(
        PLATFORM_LAYOUT_EDITOR_SCREEN_ID,
      );
    }
    expect(
      registry.getScreen(`document-designer:screen:${PLATFORM_LAYOUT_EDITOR_SCREEN_ID}`)?.access,
    ).toEqual({ roles: ["SystemAdmin"] });
    expect(documentDesignerClient().components).toHaveProperty(PLATFORM_LAYOUT_EDITOR_SCREEN_ID);
  });

  test("the client plugin provides exactly the cell renderers the two overviews name", () => {
    const registry = createRegistry(features);
    const columns = ["templates", "platform-templates"].flatMap((id) => {
      const screen = registry.getScreen(`document-designer:screen:${id}`);
      if (screen?.type !== "projectionList") throw new Error("not a projectionList");
      return screen.columns;
    });
    const named = Object.values(DocumentDesignerCells).filter((name) =>
      JSON.stringify(columns).includes(name),
    );
    const provided = Object.keys(documentDesignerClient().columnRenderers ?? {});
    expect(provided.sort()).toEqual(named.sort());
  });
});

describe("document-designer PDF editor screen", () => {
  test("is a dormant custom screen of the feature that the PDF edit action targets", () => {
    const registry = createRegistry(features);
    const screen = registry.getScreen(`document-designer:screen:${PDF_TEMPLATE_EDITOR_SCREEN_ID}`);
    expect(screen?.type).toBe("custom");
    expect(screen?.dormant).toBe(true);
    expect(TEMPLATE_EDITOR_SCREENS["document-pdf"]).toBe(PDF_TEMPLATE_EDITOR_SCREEN_ID);
    expect(documentDesignerClient().components).toHaveProperty(PDF_TEMPLATE_EDITOR_SCREEN_ID);
  });
});

describe("document-designer create-variant screen", () => {
  test("only the tenant overview offers it, on rows whose base allows variants", () => {
    const registry = createRegistry(features);
    const screen = registry.getScreen(`document-designer:screen:${CREATE_VARIANT_SCREEN_ID}`);
    expect(screen).toMatchObject({
      type: "actionForm",
      handler: "template-resolver:write:create-variant",
    });
    const drawerOf = (id: string) => {
      const list = registry.getScreen(`document-designer:screen:${id}`);
      return list?.type === "projectionList"
        ? list.rowActions?.find((action) => action.id === "create-variant")
        : undefined;
    };
    expect(drawerOf("templates")).toMatchObject({
      kind: "drawer",
      visible: { field: "variantsEnabled", eq: true },
    });
    expect(drawerOf("platform-templates")).toBeUndefined();
  });
});
