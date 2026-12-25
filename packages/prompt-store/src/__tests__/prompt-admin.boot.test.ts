import { describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { type RowActionWriteHandler, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { rolesOf } from "@cosmicdrift/kumiko-testing/helpers";
import type { ListRowAction } from "@cosmicdrift/kumiko-types/screen";
import {
  PROMPT_ADMIN_EDIT_SCREEN_ID,
  PROMPT_ADMIN_SCREEN_ID,
  PromptStoreHandlers,
} from "../constants.ts";
import { promptStoreFeature } from "../feature.ts";
import { defaultTranslations } from "../web/i18n.ts";

function isRevertWriteAction(action: ListRowAction): action is RowActionWriteHandler {
  return action.id === "revert" && "handler" in action;
}

describe("prompt-store screen + handler access alignment", () => {
  test("boot-validates with prompt-admin screen registered", () => {
    const features = composeFeatures(
      [aiFoundationFeature, promptStoreFeature] as unknown as Parameters<typeof composeFeatures>[0],
      { includeBundled: true },
    );
    expect(() =>
      validateBoot(features as unknown as Parameters<typeof validateBoot>[0]),
    ).not.toThrow();
  });

  test("prompt-admin screen is TenantAdmin + SystemAdmin gated", () => {
    const screen = promptStoreFeature.screens[PROMPT_ADMIN_SCREEN_ID];
    expect(screen?.type).toBe("projectionList");
    expect(rolesOf(screen?.access)).toEqual(["TenantAdmin", "SystemAdmin"]);
  });

  test("list and editor are two separate screens, not one component with state", () => {
    const list = promptStoreFeature.screens[PROMPT_ADMIN_SCREEN_ID];
    const edit = promptStoreFeature.screens[PROMPT_ADMIN_EDIT_SCREEN_ID];
    expect(list).toMatchObject({ type: "projectionList" });
    expect(list?.id).not.toBe(edit?.id);
    expect(edit?.type).toBe("projectionDetail");
    expect(edit).toMatchObject({ type: "projectionDetail", listScreenId: PROMPT_ADMIN_SCREEN_ID });
    expect(rolesOf(edit?.access)).toEqual(["TenantAdmin", "SystemAdmin"]);
  });

  test("only the list screen has its own nav entry — the editor is reached via row action", () => {
    const navIds = Object.values(promptStoreFeature.navs).map((nav) => nav.screen);
    expect(navIds).toContain("prompt-store:screen:prompt-admin");
    expect(navIds).not.toContain("prompt-store:screen:prompt-admin-edit");
  });

  test("keys/revisions queries and edit/revert handlers share admin roles", () => {
    expect(rolesOf(promptStoreFeature.queryHandlers["keys"]?.access)).toEqual([
      "TenantAdmin",
      "SystemAdmin",
    ]);
    expect(rolesOf(promptStoreFeature.queryHandlers["revisions"]?.access)).toEqual([
      "TenantAdmin",
      "SystemAdmin",
    ]);
    expect(rolesOf(promptStoreFeature.writeHandlers["edit"]?.access)).toEqual([
      "TenantAdmin",
      "SystemAdmin",
    ]);
    expect(rolesOf(promptStoreFeature.writeHandlers["revert"]?.access)).toEqual([
      "TenantAdmin",
      "SystemAdmin",
    ]);
  });

  test("revision history offers revert only on non-active rows and renders isActive as boolean", () => {
    const edit = promptStoreFeature.screens[PROMPT_ADMIN_EDIT_SCREEN_ID];
    const sections =
      edit && "layout" in edit && typeof edit.layout === "object" ? edit.layout.sections : [];
    const history = sections.find((section) => section.id === "history");
    const declaredColumns = history && "columns" in history ? history.columns : [];
    const columns = typeof declaredColumns === "number" ? [] : (declaredColumns ?? []);
    const rowActions = history && "rowActions" in history ? (history.rowActions ?? []) : [];
    const revertAction = rowActions.find(isRevertWriteAction);
    expect(revertAction?.visible).toEqual({ field: "isActive", eq: false });
    const isActiveColumn = columns
      .flatMap((column) => (typeof column === "string" ? [] : [column]))
      .find((column) => column.field === "isActive");
    expect(isActiveColumn?.renderer).toMatchObject({ format: "boolean" });
  });

  test("the declarative edit screen sends payloads the edit and revert handlers accept", () => {
    const edit = promptStoreFeature.screens[PROMPT_ADMIN_EDIT_SCREEN_ID];
    const sections =
      edit && "layout" in edit && typeof edit.layout === "object" ? edit.layout.sections : [];

    const content = sections.find((section) => section.id === "content");
    expect(content && "handler" in content ? content.handler : undefined).toBe(
      PromptStoreHandlers.edit,
    );
    const formFields = content && "fields" in content ? content.fields : [];
    // promptKey is hidden but must stay in the form so it is submitted.
    expect(formFields).toContainEqual({ field: "promptKey", visible: false });
    const submitted = { promptKey: "demo:prompt", content: "new text" };
    expect(promptStoreFeature.writeHandlers["edit"]?.schema.safeParse(submitted).success).toBe(
      true,
    );

    const history = sections.find((section) => section.id === "history");
    const rowActions = history && "rowActions" in history ? (history.rowActions ?? []) : [];
    const revertAction = rowActions.find(isRevertWriteAction);
    expect(revertAction?.handler).toBe(PromptStoreHandlers.revert);
    const map =
      revertAction?.payload && "map" in revertAction.payload ? revertAction.payload.map : {};
    const row: Record<string, unknown> = { promptKey: "demo:prompt", revision: 2 };
    const revertPayload = Object.fromEntries(
      Object.entries(map).map(([payloadKey, rowField]) => [payloadKey, row[rowField]]),
    );
    expect(revertPayload).toEqual({ promptKey: "demo:prompt", toRevision: 2 });
    expect(
      promptStoreFeature.writeHandlers["revert"]?.schema.safeParse(revertPayload).success,
    ).toBe(true);
  });

  test("revision history shows which model each revision carries, translated", () => {
    const edit = promptStoreFeature.screens[PROMPT_ADMIN_EDIT_SCREEN_ID];
    const sections =
      edit && "layout" in edit && typeof edit.layout === "object" ? edit.layout.sections : [];
    const history = sections.find((section) => section.id === "history");
    const declaredColumns = history && "columns" in history ? history.columns : [];
    const columns = typeof declaredColumns === "number" ? [] : (declaredColumns ?? []);
    expect(columns).toContainEqual({ field: "model", label: "prompt-store.admin.col.model" });
    expect(defaultTranslations["en"]?.["prompt-store.admin.col.model"]).toBe("Model");
    expect(defaultTranslations["de"]?.["prompt-store.admin.col.model"]).toBe("Modell");
  });
});
