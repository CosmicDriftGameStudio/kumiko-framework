import { describe, expect, test } from "bun:test";
import { MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import { createPatCreateScreen, patListScreen } from "../screens.ts";
import { PAT_MINT_SCREEN_ID, PAT_SCREEN_ID } from "../web/constants.ts";
import { PAT_FEATURE_I18N, patScopeOptionTranslations } from "../web/i18n.ts";
import type { PatScopeConfig } from "../web/scopes.ts";

const PAT_STATUSES = ["active", "revoked", "expired"] as const;

describe("PAT list status column", () => {
  test("renders the computed status through enumOption with a translation per status", () => {
    const statusColumn = patListScreen.columns.find(
      (column) => typeof column !== "string" && column.field === "status",
    );
    if (statusColumn === undefined || typeof statusColumn === "string") {
      throw new Error("status column missing");
    }
    const renderer = statusColumn.renderer;
    if (
      typeof renderer !== "object" ||
      !("format" in renderer) ||
      renderer.format !== "enumOption"
    ) {
      throw new Error("status column must use the enumOption format");
    }
    for (const status of PAT_STATUSES) {
      expect(PAT_FEATURE_I18N[`${renderer.keyPrefix}${status}`]?.en).toBeTruthy();
    }
  });
});

describe("PAT list pagination contract", () => {
  // `mine` accepts only `limit` (no offset/totalCount), so a pager would
  // re-serve page 1 and hide older tokens from revocation.
  test("fetches one max-size page and renders no pager", () => {
    expect(patListScreen.pagination).toBe(false);
    expect(patListScreen.pageSize).toBe(MAX_LIST_LIMIT);
  });
});

describe("PAT list scopes column and sorting", () => {
  const scopesColumn = patListScreen.columns.find(
    (column) => typeof column !== "string" && column.field === "scopes",
  );

  test("scopes render through the same option keys as the create screen's scope levels", () => {
    const scopeConfig: PatScopeConfig = {
      ledger: { label: "Billing", read: ["ledger:read"], write: ["ledger:write"] },
    };
    const translations = patScopeOptionTranslations(scopeConfig);
    if (scopesColumn === undefined || typeof scopesColumn === "string") {
      throw new Error("scopes column missing");
    }
    const renderer = scopesColumn.renderer;
    if (
      typeof renderer !== "object" ||
      !("format" in renderer) ||
      renderer.format !== "enumOption"
    ) {
      throw new Error("scopes column must use the enumOption format");
    }
    expect(translations[`${renderer.keyPrefix}ledger:write`]?.en).toBe("Billing (read and change)");
  });

  test("only columns the `mine` query can order by stay sortable", () => {
    const unsortable = patListScreen.columns
      .filter((column) => typeof column !== "string" && column.sortable === false)
      .map((column) => (typeof column === "string" ? column : column.field));
    expect(unsortable.sort()).toEqual(["lastUsedAt", "prefix", "scopes", "status"]);
  });
});

describe("PAT list create entry and empty state", () => {
  test("the empty state offers the same create action as the header", () => {
    const [toolbarCreate] = patListScreen.toolbarActions ?? [];
    const emptyAction = patListScreen.emptyState?.action;
    expect(toolbarCreate?.kind).toBe("navigate");
    expect(emptyAction?.kind).toBe("navigate");
    expect(emptyAction?.id).toBe(toolbarCreate?.id);
  });
});

describe("PAT list last used column", () => {
  test('says "Never" for a token nothing has called yet', () => {
    const column = patListScreen.columns.find(
      (entry) => typeof entry !== "string" && entry.field === "lastUsedAt",
    );
    expect(column).toMatchObject({ renderer: { emptyLabel: "pat.list.lastUsed.never" } });
    expect(PAT_FEATURE_I18N["pat.list.lastUsed.never"]?.en).toBe("Never");
  });

  test("a phone card names expiry and last use, prefix and creation date are left out", () => {
    const columns = patListScreen.columns.filter((column) => typeof column !== "string");
    expect(columns.filter((column) => column.cardLabel).map((column) => column.field)).toEqual([
      "expiresAt",
      "lastUsedAt",
    ]);
    expect(columns.filter((column) => column.hideOnNarrow).map((column) => column.field)).toEqual([
      "prefix",
      "createdAt",
    ]);
  });
});

describe("PAT create screen", () => {
  test("is a web-only custom screen that leads back to the token list", () => {
    expect(createPatCreateScreen()).toMatchObject({
      id: PAT_MINT_SCREEN_ID,
      type: "custom",
      native: "web-only",
      listScreenId: PAT_SCREEN_ID,
      renderer: { react: { __component: PAT_MINT_SCREEN_ID } },
    });
  });

  test("the top text depends on the kinds the app offers", () => {
    expect(createPatCreateScreen(["mcp"]).description).toBe("pat.create.description.mcp");
    expect(createPatCreateScreen(["api"]).description).toBe("pat.create.description.api");
    expect(createPatCreateScreen(["api", "mcp"]).description).toBe("pat.create.description.both");
  });
});
