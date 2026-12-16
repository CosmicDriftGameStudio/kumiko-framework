import { describe, expect, test } from "bun:test";
import { MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import { isFieldsEditSection, sectionFieldSpecs } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  PAT_FEATURE_I18N,
  PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY,
  patScopeDescriptionKey,
  patScopeOptionTranslations,
} from "../i18n.ts";
import { createPatMintScreen, patListScreen } from "../screens.ts";
import { MCP_TOKEN_MAX_DAYS_CEILING, PatHandlers, PatQueries } from "../web/constants.ts";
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

  test("scopes render through the same option keys as the mint form's scopes options", () => {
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
    expect(unsortable.sort()).toEqual(["prefix", "scopes", "status"]);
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

describe("PAT mint screen form", () => {
  const scopes: PatScopeConfig = {
    ledger: {
      label: "Billing",
      description: "Invoices and payments",
      read: ["ledger:read"],
      write: ["ledger:write"],
    },
    reports: { label: "Reports", read: ["reports:read"] },
  };
  const fieldSections = (screen: ReturnType<typeof createPatMintScreen>) =>
    screen.layout.sections.filter(isFieldsEditSection).map(sectionFieldSpecs);
  const layoutField = (screen: ReturnType<typeof createPatMintScreen>, name: string) =>
    fieldSections(screen)
      .flat()
      .find((entry) => (typeof entry === "string" ? entry === name : entry.field === name));

  test("the lifetime is required and has no default: the form takes the start value from create-form", () => {
    const screen = createPatMintScreen(scopes, ["api", "mcp"]);
    expect(screen.fields["expiresInDays"]).toMatchObject({ required: true, min: 1 });
    expect(screen.fields["expiresInDays"]).not.toHaveProperty("default");
    expect(screen.load).toEqual({ query: PatQueries.createForm });
  });

  test("an MCP-only form caps the lifetime at the MCP ceiling", () => {
    const screen = createPatMintScreen(scopes, ["mcp"]);
    expect(screen.fields["expiresInDays"]).toMatchObject({ max: MCP_TOKEN_MAX_DAYS_CEILING });
  });

  test("the top text depends on the kinds the app offers", () => {
    expect(createPatMintScreen(scopes, ["mcp"]).description).toBe("pat.create.description.mcp");
    expect(createPatMintScreen(scopes, ["api"]).description).toBe("pat.create.description.api");
    expect(createPatMintScreen(scopes, ["api", "mcp"]).description).toBe(
      "pat.create.description.both",
    );
  });

  test("the first section asks name, kind, lifetime, scopes in that order; kind only with a choice", () => {
    const names = (kinds: readonly ("api" | "mcp")[]) =>
      (fieldSections(createPatMintScreen(scopes, kinds))[0] ?? []).map((entry) =>
        typeof entry === "string" ? entry : entry.field,
      );
    expect(names(["api", "mcp"])).toEqual(["name", "kind", "expiresInDays", "scopes"]);
    expect(names(["mcp"])).toEqual(["name", "expiresInDays", "scopes"]);
  });

  test("a read-only scope gets no (read) suffix and says that it cannot change anything", () => {
    const translations = patScopeOptionTranslations(scopes);
    const prefix = Object.keys(translations).find((key) => key.endsWith("reports:read"));
    if (prefix === undefined) throw new Error("reports option missing");
    expect(translations[prefix]?.en).toBe("Reports");
    const scopesField = layoutField(createPatMintScreen(scopes), "scopes");
    if (typeof scopesField === "string" || scopesField === undefined) {
      throw new Error("scopes needs the object form");
    }
    expect(scopesField.optionDescriptions?.["reports:read"]).toBe(
      PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY,
    );
    expect(scopesField.optionDescriptions?.["ledger:read"]).toBe(patScopeDescriptionKey("ledger"));
    expect(scopesField.optionDescriptions?.["ledger:write"]).toBe(patScopeDescriptionKey("ledger"));
  });

  test("a single scope option is preselected, several are not", () => {
    const single = createPatMintScreen({ reports: scopes["reports"] as never });
    expect(single.fields["scopes"]).toMatchObject({ default: ["reports:read"] });
    expect(createPatMintScreen(scopes).fields["scopes"]).not.toHaveProperty("default");
  });

  test("the code fields appear only when the account needs that code", () => {
    const screen = createPatMintScreen(scopes);
    const mfa = layoutField(screen, "mfaCode");
    const mail = layoutField(screen, "emailCode");
    const appCondition = { field: "asksMfaCode", eq: true };
    const mailCondition = { field: "asksMailCode", eq: true };
    expect(mfa).toMatchObject({ visible: appCondition, required: appCondition });
    expect(mail).toMatchObject({
      visible: mailCondition,
      required: mailCondition,
      codeRequest: { handler: PatHandlers.createCodeRequest, targetField: "emailRequestId" },
    });
  });

  test("helper fields stay hidden; the two flags are not submitted", () => {
    const screen = createPatMintScreen(scopes);
    expect(layoutField(screen, "emailRequestId")).toMatchObject({ visible: false });
    for (const flag of ["asksMfaCode", "asksMailCode"]) {
      expect(layoutField(screen, flag)).toMatchObject({ visible: false, submit: false });
    }
  });

  test("the hint after creation names where the token goes: MCP variant only for MCP-only apps", () => {
    expect(createPatMintScreen(scopes, ["mcp"]).reveal?.warning).toBe("pat.created.hint.mcp");
    expect(createPatMintScreen(scopes, ["api", "mcp"]).reveal?.warning).toBe("pat.created.hint");
  });
});
