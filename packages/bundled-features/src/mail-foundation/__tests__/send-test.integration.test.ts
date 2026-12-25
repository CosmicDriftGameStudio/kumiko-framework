// The settings form's test mail: it reaches the calling admin's own address only, and a failure
// answers with a reason a person understands, never with what the mail server said.

import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { storedAccount } from "../../__tests__/account-stage.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import {
  clearInbox,
  createMailTransportInMemoryFeature,
  getInbox,
} from "../../mail-transport-inmemory/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createUserFeature } from "../../user/index.ts";
import { createMailFoundationFeature, MAIL_TRANSPORT_EXTENSION } from "../feature.ts";
import { MAIL_PROBE_KEYS } from "../i18n.ts";

const SEND_TEST = "mail-foundation:write:send-test";
const SERVER_REPLY = "535 authentication failed for relay-user";

const rejectingTransport = defineFeature("send-test-rejecting", (r) => {
  r.requires({ features: ["mail-foundation"] });
  r.applyExtension({
    name: MAIL_TRANSPORT_EXTENSION,
    entity: "rejecting",
    selectableInSettings: false,
    build: async () => ({
      send: async () => {
        throw new Error(SERVER_REPLY);
      },
    }),
  });
});

const stack = setupTestStackForSuite(() => {
  const configResolver = createConfigResolver();
  return {
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createMailFoundationFeature(),
      createMailTransportInMemoryFeature(),
      rejectingTransport,
    ],
    extraContext: ({ registry }) => ({
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
    }),
  };
});

async function adminWithProvider(provider: string) {
  const admin = await storedAccount(stack, { roles: ["TenantAdmin"] });
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "mail-foundation:config:provider", value: provider },
    admin,
  );
  return admin;
}

describe("mail-foundation:write:send-test", () => {
  test("sends to the calling admin's own address and to nobody else", async () => {
    const admin = await adminWithProvider("inmemory");
    clearInbox(admin.tenantId);

    await stack.http.writeOk(SEND_TEST, {}, admin);

    expect(getInbox(admin.tenantId).map((mail) => mail.to)).toEqual([admin.email]);
    expect(getInbox(admin.tenantId)[0]?.subject).toBe("Test email: your email sending works");
  });

  test("a rejected mail answers with the plain reason, not the server's reply", async () => {
    const admin = await adminWithProvider("rejecting");

    const error = await stack.http.writeErr(SEND_TEST, {}, admin);

    expect(error.i18nKey).toBe(MAIL_PROBE_KEYS.sendRejected);
    expect(JSON.stringify(error)).not.toContain(SERVER_REPLY);
  });

  test("without an own provider and without an app sender it says nothing is set up", async () => {
    const admin = await adminWithProvider("");

    const error = await stack.http.writeErr(SEND_TEST, {}, admin);

    expect(error.i18nKey).toBe(MAIL_PROBE_KEYS.notConfigured);
  });

  test("a caller without a stored address is told to add one", async () => {
    const admin = createTestUser({ id: 901, tenantId: testTenantId(901), roles: ["TenantAdmin"] });

    const error = await stack.http.writeErr(SEND_TEST, {}, admin);

    expect(error.i18nKey).toBe(MAIL_PROBE_KEYS.testNoRecipient);
  });

  test("a member without the admin role cannot send", async () => {
    const member = await storedAccount(stack, { roles: ["User"] });

    const error = await stack.http.writeErr(SEND_TEST, {}, member);

    expect(error.httpStatus).toBe(403);
  });
});
