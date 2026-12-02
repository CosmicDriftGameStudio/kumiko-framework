import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { access, type RowAction, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createDeliveryFeature } from "../../delivery/index.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { MEMBERS_SCREEN_ID } from "../../tenant/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { AuthMfaHandlers, MFA_ADMIN_RESET_SCREEN_ID } from "../web/constants.ts";

const MEMBER_RESET_ACTION: RowAction = {
  kind: "navigate",
  id: "reset-member-mfa",
  label: "Reset two-factor authentication",
  screen: `auth-mfa:screen:${MFA_ADMIN_RESET_SCREEN_ID}`,
  params: { map: { userId: "userId" } },
  visible: { field: "status", eq: "active" },
};

function authMfa(options: { readonly adminReset: boolean }) {
  return createAuthMfaFeature({
    setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
    ...(options.adminReset && { adminReset: { appName: "Kumiko Test" } }),
  });
}

function stackWith(authMfaFeature: ReturnType<typeof authMfa>, memberRowActions: RowAction[]) {
  return [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature({ memberRowActions }),
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport: createInMemoryTransport(),
      resolveEmail: async () => "unused@test.local",
    }),
    createAuthFoundationFeature(),
    createSessionsFeature(),
    authMfaFeature,
  ];
}

import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";

describe("auth-mfa admin reset screen", () => {
  beforeAll(() => {
    configureEntityFieldEncryption(createTestEnvelopeCipher(randomBytes(32).toString("base64")));
  });
  // The cipher is process-wide: left in place it satisfies the boot probe of later test files.
  afterAll(() => configureEntityFieldEncryption(undefined));

  test("with adminReset the form is registered, calls the handler and is admin-only", () => {
    const screen = authMfa({ adminReset: true }).screens[MFA_ADMIN_RESET_SCREEN_ID];
    if (screen?.type !== "actionForm") throw new Error("expected an actionForm screen");
    expect(screen.handler).toBe(AuthMfaHandlers.adminReset);
    expect(Object.keys(screen.fields)).toEqual(["userId", "currentPassword", "mfaCode"]);
    expect(screen.fields["currentPassword"]).toMatchObject({ format: "password", sensitive: true });
    expect(screen.access).toEqual({ roles: access.admin });
    expect(screen.valueDisplay).toBe("text");
    const shown =
      screen.layout?.sections.flatMap((section) => ("fields" in section ? section.fields : [])) ??
      [];
    expect(shown).toContainEqual({ field: "userId", readOnly: true });
    expect(screen.fields["userId"]).toMatchObject({
      type: "reference",
      entity: "user:user",
      labelField: "displayName",
    });
  });

  test("without adminReset there is no such screen", () => {
    expect(authMfa({ adminReset: false }).screens[MFA_ADMIN_RESET_SCREEN_ID]).toBeUndefined();
  });

  test("a members row action navigates to the form with the row's userId and boots", () => {
    const stack = stackWith(authMfa({ adminReset: true }), [MEMBER_RESET_ACTION]);
    expect(() => validateBoot(stack)).not.toThrow();
    const tenant = createTenantFeature({ memberRowActions: [MEMBER_RESET_ACTION] });
    const members = tenant.screens[MEMBERS_SCREEN_ID];
    if (members?.type !== "projectionList") throw new Error("expected projectionList");
    expect(members.rowActions?.map((action) => action.id)).toContain("reset-member-mfa");
  });

  test("the row action fails boot when adminReset is off, naming the missing screen", () => {
    expect(() =>
      validateBoot(stackWith(authMfa({ adminReset: false }), [MEMBER_RESET_ACTION])),
    ).toThrow(/auth-mfa-admin-reset/);
  });
});
