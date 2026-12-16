import { describe, expect, test } from "bun:test";
import { PAT_TOKEN_PREFIX } from "@cosmicdrift/kumiko-framework/api";
import { fieldOptionLabelKey } from "@cosmicdrift/kumiko-renderer/headless";
import { EXT_CREDENTIAL_REVOKER, EXT_TOKEN_VERIFIER } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createPersonalAccessTokensFeature } from "../feature.ts";
import { patScopeOptionTranslations } from "../i18n.ts";
import { patScopesFromFeature } from "../index.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { patGrantOptions } from "../screens.ts";
import { PAT_MINT_SCREEN_ID, PAT_SCREEN_ID, PatHandlers, PatQueries } from "../web/constants.ts";
import { expandScopes, type PatScopeConfig, parseGrant } from "../web/scopes.ts";

describe("patScopesFromFeature", () => {
  test("returns the scope catalog the PAT feature was created with", () => {
    const scopes: PatScopeConfig = {
      billing: { label: "Billing", read: ["billing:query:*"], write: ["billing:write:*"] },
      ledger: { label: "Ledger", read: ["ledger:query:*"] },
    };
    expect(patScopesFromFeature(createPersonalAccessTokensFeature({ scopes }))).toEqual(scopes);
  });

  test("returns undefined for a feature that is not the PAT feature", () => {
    expect(patScopesFromFeature(createConfigFeature())).toBeUndefined();
  });
});

describe("createPersonalAccessTokensFeature toggleable-option (tier-gating)", () => {
  test("without toggleable: feature is always-on (toggleableDefault undefined)", () => {
    expect(createPersonalAccessTokensFeature({ scopes: {} }).toggleableDefault).toBeUndefined();
  });

  test("toggleable:{default:false} makes the feature tier-gatable, fail-closed", () => {
    const feature = createPersonalAccessTokensFeature({
      scopes: {},
      toggleable: { default: false },
    });
    expect(feature.toggleableDefault).toBe(false);
  });

  test("toggleable:{default:true} declares toggleable, enabled-by-default", () => {
    const feature = createPersonalAccessTokensFeature({
      scopes: {},
      toggleable: { default: true },
    });
    expect(feature.toggleableDefault).toBe(true);
  });
});

describe("createPersonalAccessTokensFeature — tokenVerifier registration", () => {
  test('registers via r.applyExtension({ name: EXT_TOKEN_VERIFIER, entity: "pat", ... }) instead of a patResolver field', () => {
    const feature = createPersonalAccessTokensFeature({ scopes: {} });
    expect(feature.extensionUsages).toHaveLength(3);
    const verifier = feature.extensionUsages.find(
      (usage) => usage.extensionName === EXT_TOKEN_VERIFIER,
    );
    expect(verifier?.entityName).toBe("pat");
    expect(verifier?.options).toMatchObject({
      shape: { kind: "prefix", prefix: PAT_TOKEN_PREFIX },
    });
    const revoker = feature.extensionUsages.find(
      (usage) => usage.extensionName === EXT_CREDENTIAL_REVOKER,
    );
    expect(revoker?.entityName).toBe("personal-access-tokens");
    expect(typeof revoker?.options?.["revokeAllForUser"]).toBe("function");
  });

  test("requires auth-foundation (owner of EXT_TOKEN_VERIFIER)", () => {
    const feature = createPersonalAccessTokensFeature({ scopes: {} });
    expect(feature.requires).toContain("auth-foundation");
  });
});

describe("createPersonalAccessTokensFeature — declarative screens", () => {
  test('registers no screen of type "custom"', () => {
    const feature = createPersonalAccessTokensFeature({ scopes: {} });
    const screens = Object.values(feature.screens);
    expect(screens.length).toBeGreaterThan(0);
    expect(screens.some((screen) => screen.type === "custom")).toBe(false);
  });

  test("list screen is a projectionList on PatQueries.mine with a revoke rowAction", () => {
    const feature = createPersonalAccessTokensFeature({ scopes: {} });
    const list = feature.screens[PAT_SCREEN_ID];
    expect(list?.type).toBe("projectionList");
    if (list?.type !== "projectionList") throw new Error("expected a projectionList screen");
    expect(list.query).toBe(PatQueries.mine);
    const revoke = list.rowActions?.find((action) => action.id === "revoke");
    expect(revoke).toMatchObject({ handler: PatHandlers.revoke, kind: "writeHandler" });
  });

  test("mint screen is a secretMint on PatHandlers.create that reveals the token, the MCP address and the end date, nothing else", () => {
    const feature = createPersonalAccessTokensFeature({ scopes: {} });
    const mint = feature.screens[PAT_MINT_SCREEN_ID];
    expect(mint?.type).toBe("secretMint");
    if (mint?.type !== "secretMint") throw new Error("expected a secretMint screen");
    expect(mint.handler).toBe(PatHandlers.create);
    expect(mint.reveal.fields.map((field) => field.field)).toEqual([
      "token",
      "mcpPath",
      "expiresAt",
    ]);
  });
});

describe("createPersonalAccessTokensFeature — tier gate on the screens", () => {
  test("both screens render only when the availability probe answers enabled", () => {
    const feature = createPersonalAccessTokensFeature({ scopes: {} });
    for (const id of [PAT_SCREEN_ID, PAT_MINT_SCREEN_ID]) {
      expect(feature.screens[id]?.visibleWhen).toEqual({
        query: PatQueries.availability,
        field: "enabled",
        eq: true,
      });
      expect(feature.screens[id]?.fallback).toBeUndefined();
    }
  });

  test("lockedFallbackScreen becomes the fallback of both screens", () => {
    const feature = createPersonalAccessTokensFeature({
      scopes: {},
      lockedFallbackScreen: "upgrade-notice",
    });
    for (const id of [PAT_SCREEN_ID, PAT_MINT_SCREEN_ID]) {
      expect(feature.screens[id]?.fallback).toBe("upgrade-notice");
    }
  });
});

describe("createPersonalAccessTokensFeature — agent exposure", () => {
  test("neither the token list nor the mint screen is exposed to agents", () => {
    const feature = createPersonalAccessTokensFeature({ scopes: {} });
    for (const id of [PAT_SCREEN_ID, PAT_MINT_SCREEN_ID]) {
      expect(feature.screens[id]?.agent).toEqual({ expose: false });
    }
  });
});

describe("createPersonalAccessTokensFeature — listScreen option", () => {
  function listScreenOf(feature: ReturnType<typeof createPersonalAccessTokensFeature>) {
    const screen = feature.screens[PAT_SCREEN_ID];
    if (screen?.type !== "projectionList") throw new Error("expected a projectionList screen");
    return screen;
  }

  test("description and slots land on the list screen only when given", () => {
    const plain = listScreenOf(createPersonalAccessTokensFeature({ scopes: {} }));
    expect(plain.description).toBeUndefined();
    expect(plain.slots).toBeUndefined();

    const slots = { header: { react: { __component: "PatHowTo" } } };
    const custom = createPersonalAccessTokensFeature({
      scopes: {},
      listScreen: { description: "app.pat.description", slots },
    });
    expect(listScreenOf(custom).description).toBe("app.pat.description");
    expect(listScreenOf(custom).slots).toEqual(slots);
    expect(custom.screens[PAT_MINT_SCREEN_ID]?.description).toBe("pat.create.description.both");
  });

  test("a wider listScreen object cannot override agent exposure or access", () => {
    const wider = {
      description: "app.pat.description",
      agent: { expose: true },
      access: { roles: ["Guest"] },
    };
    const screen = listScreenOf(
      createPersonalAccessTokensFeature({ scopes: {}, listScreen: wider }),
    );
    const plain = listScreenOf(createPersonalAccessTokensFeature({ scopes: {} }));
    expect(screen.description).toBe("app.pat.description");
    expect(screen.agent).toEqual({ expose: false });
    expect(screen.access).toEqual(plain.access);
  });
});

describe("patGrantOptions", () => {
  test("a read-only domain yields only <domain>:read", () => {
    const scopes: PatScopeConfig = { billing: { label: "Billing", read: ["billing:query:*"] } };
    expect(patGrantOptions(scopes)).toEqual(["billing:read"]);
  });

  test("a domain with a non-empty write set additionally yields <domain>:write", () => {
    const scopes: PatScopeConfig = {
      ledger: { label: "Ledger", read: ["ledger:query:*"], write: ["ledger:write:*"] },
    };
    expect(patGrantOptions(scopes)).toEqual(["ledger:read", "ledger:write"]);
  });

  test("every generated grant string round-trips through parseGrant/expandScopes", () => {
    const scopes: PatScopeConfig = {
      billing: { label: "Billing", read: ["billing:query:*"] },
      ledger: { label: "Ledger", read: ["ledger:query:*"], write: ["ledger:write:*"] },
    };
    for (const grant of patGrantOptions(scopes)) {
      const parsed = parseGrant(grant);
      expect(parsed).not.toBeNull();
      expect(scopes[parsed?.domain ?? ""]).toBeDefined();
      expect(expandScopes(scopes, [grant]).length).toBeGreaterThan(0);
    }
    // A read-level grant must not leak the domain's write QNs.
    expect(expandScopes(scopes, ["ledger:read"])).toEqual(["ledger:query:*"]);
    expect(expandScopes(scopes, ["ledger:write"])).toEqual(
      expect.arrayContaining(["ledger:query:*", "ledger:write:*"]),
    );
  });
});

describe("patScopeOptionTranslations", () => {
  test("option-label keys match the renderer's actual resolution convention (fieldOptionLabelKey)", () => {
    const scopes: PatScopeConfig = {
      billing: { label: "Billing", read: ["billing:query:*"], write: ["billing:write:*"] },
    };
    const translations = patScopeOptionTranslations(scopes);
    // fieldOptionLabelKey is the exact function the mint form's multiSelect
    // uses at render time (buildOptionLabels, headless/view-model/edit.ts) —
    // building the same key here and looking it up in `translations` proves
    // the label actually reaches the renderer instead of silently falling
    // back to the raw grant string.
    const readKey = fieldOptionLabelKey(
      "personal-access-tokens",
      "__action-form__",
      "scopes",
      "billing:read",
    );
    const writeKey = fieldOptionLabelKey(
      "personal-access-tokens",
      "__action-form__",
      "scopes",
      "billing:write",
    );
    expect(translations[readKey]?.en).toBe("Billing (read)");
    expect(translations[writeKey]?.en).toBe("Billing (read and change)");
  });
});

describe("store_api_tokens indexes", () => {
  test("store_api_tokens indexes userId for per-user lookups", () => {
    expect(apiTokenTable.indexes).toContainEqual(
      expect.objectContaining({ name: "store_api_tokens_user_id_idx", columns: ["user_id"] }),
    );
  });
});
