// The admin-reset wiring of the recipe boots: row action to the form, tightening option, audit facet.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  auditWithOwnObjectTypes,
  createMfaWithAdminReset,
  RESET_MEMBER_MFA_ACTION,
  tenantWithResetAction,
} from "../admin-reset";

const objectLabels = defineFeature("sample-audit-labels", (r) => {
  r.translations({ keys: { "sample.audit.object.invoice": { en: "Invoice" } } });
});

describe("auth-mfa recipe: admin reset", () => {
  beforeAll(() => {
    configureEntityFieldEncryption(createTestEnvelopeCipher(randomBytes(32).toString("base64")));
  });
  // The cipher is process-wide: left in place it satisfies the boot probe of later test files.
  afterAll(() => configureEntityFieldEncryption(undefined));

  test("the members row action, the reset form and the audit facet boot together", () => {
    expect(() =>
      validateBoot([
        createConfigFeature(),
        createUserFeature(),
        tenantWithResetAction,
        createDeliveryFeature(),
        createChannelEmailFeature({
          transport: createInMemoryTransport(),
          resolveEmail: async () => "unused@test.local",
        }),
        createAuthFoundationFeature(),
        createSessionsFeature(),
        createMfaWithAdminReset({
          setupTokenSecret: "sample-mfa-setup-token-secret-at-least-32-bytes!!",
          challengeTokenSecret: "sample-mfa-challenge-secret-at-least-32-bytes!!",
        }),
        auditWithOwnObjectTypes,
        objectLabels,
      ]),
    ).not.toThrow();
  });

  test("the row action opens the reset form with the row's userId", () => {
    expect(RESET_MEMBER_MFA_ACTION).toMatchObject({
      kind: "navigate",
      params: { map: { userId: "userId" } },
    });
  });
});
