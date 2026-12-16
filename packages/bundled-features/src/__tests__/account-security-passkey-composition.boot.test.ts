import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  ACCOUNT_SECURITY_SCREEN_ID,
  createAccountSecurityFeature,
} from "../account-security/index.ts";
import { createAuthFoundationFeature } from "../auth-foundation/index.ts";
import { createAuthMfaFeature, mfaVerifierFromFeature } from "../auth-mfa/index.ts";
import {
  AUTH_PASSKEY_MINE_SCREEN_QN,
  AuthPasskeyHandlers,
  createAuthPasskeyFeature,
  PASSKEY_ADD_PANEL_COMPONENT,
} from "../auth-passkey/index.ts";
import { createConfigFeature } from "../config/feature.ts";
import { createDeliveryFeature } from "../delivery/feature.ts";
import { createPersonalAccessTokensFeature } from "../personal-access-tokens/index.ts";
import { createSessionsFeature } from "../sessions/index.ts";
import { createTenantFeature } from "../tenant/index.ts";
import { createUserFeature } from "../user/feature.ts";
import { testAuthMfaOptions } from "./auth-mfa-test-options.ts";

const authMfa = createAuthMfaFeature(testAuthMfaOptions);
const passkeyOptions = { rpId: "localhost", rpName: "Test", origins: ["http://localhost"] };
const authPasskey = createAuthPasskeyFeature({
  ...passkeyOptions,
  mfaVerifier: mfaVerifierFromFeature(authMfa),
});

function baseFeatures() {
  return [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuthFoundationFeature(),
    createPersonalAccessTokensFeature({
      scopes: {},
      mfaVerifier: mfaVerifierFromFeature(authMfa),
    }),
    createSessionsFeature(),
    authMfa,
    createDeliveryFeature(),
  ];
}

function panelIds(feature: ReturnType<typeof createAccountSecurityFeature>): string[] {
  const screen = feature.screens[ACCOUNT_SECURITY_SCREEN_ID];
  if (screen?.type !== "dashboard") throw new Error("expected a dashboard");
  return screen.panels.map((panel) => panel.id);
}

describe("account-security passkey panels", () => {
  beforeAll(() => configureEntityFieldEncryption(createTestEnvelopeCipher()));
  afterAll(() => configureEntityFieldEncryption(undefined));

  test("auth-passkey next to auth-mfa without an mfaVerifier does not boot", () => {
    const withoutVerifier = createAuthPasskeyFeature(passkeyOptions);
    expect(() => validateBoot([...baseFeatures(), withoutVerifier])).toThrow(
      /mfa-verifier-missing/,
    );
  });

  test("without auth-passkey the dashboard has no passkey panels", () => {
    const ids = panelIds(createAccountSecurityFeature());
    expect(ids).not.toContain("passkeys");
    expect(ids).not.toContain("passkey-add");
  });

  test("with auth-passkey the list screen and the add button are panels and boot validates", () => {
    const feature = createAccountSecurityFeature({ authPasskey });
    expect(panelIds(feature)).toEqual(expect.arrayContaining(["passkeys", "passkey-add"]));
    const screen = feature.screens[ACCOUNT_SECURITY_SCREEN_ID];
    if (screen?.type !== "dashboard") throw new Error("expected a dashboard");
    const list = screen.panels.find((panel) => panel.id === "passkeys");
    expect(list?.kind === "screen" && list.screen).toBe(AUTH_PASSKEY_MINE_SCREEN_QN);
    const add = screen.panels.find((panel) => panel.id === "passkey-add");
    expect(add?.kind === "custom" && add.component).toEqual({
      react: { __component: PASSKEY_ADD_PANEL_COMPONENT },
      native: { hint: "account-security:panel.passkeyAdd.nativeHint" },
    });
    expect(() => validateBoot([...baseFeatures(), authPasskey, feature])).not.toThrow();
  });

  test("auth-passkey without delivery fails at boot, the added-mail needs it", () => {
    const withoutDelivery = baseFeatures().filter((feature) => feature.name !== "delivery");
    expect(() => validateBoot([...withoutDelivery, authPasskey])).toThrow(/delivery/);
  });

  test("the list asks before deleting and renames through a drawer form", () => {
    const mine = authPasskey.screens["my-passkeys"];
    if (mine?.type !== "projectionList") throw new Error("expected a projectionList");
    const remove = mine.rowActions?.find((action) => action.id === "delete");
    expect(remove?.kind === "writeHandler" && remove.handler).toBe(AuthPasskeyHandlers.remove);
    expect(remove?.kind === "writeHandler" && remove.confirm).toBeDefined();
    const rename = mine.rowActions?.find((action) => action.id === "rename");
    expect(rename?.kind).toBe("drawer");
  });
});
