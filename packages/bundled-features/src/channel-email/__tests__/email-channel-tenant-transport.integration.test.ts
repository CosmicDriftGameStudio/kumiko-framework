// With mail-foundation mounted the email channel sends notifications flagged
// `tenantTransport: true` through the tenant's own provider; tenants without a provider
// fall back to the app transport. A tenant whose provider is configured but broken must
// fail, never fall back silently. Unflagged notifications (password reset and the like)
// always take the app transport. A provider that reads a tenant secret must get that
// tenant's secret, inline and in jobs.

import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import {
  probeWriteHandler,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { deliverySuite } from "../../delivery/__tests__/delivery-stage.ts";
import { createPlainFallbackEmailFeature } from "../../delivery/__tests__/plain-email-channel.ts";
import { DELIVERY_ATTEMPT_AGGREGATE_TYPE } from "../../delivery/constants.ts";
import { createMailFoundationFeature } from "../../mail-foundation/feature.ts";
import {
  MAIL_TRANSPORT_EXTENSION,
  type MailTransportPlugin,
  tenantMailTransport,
} from "../../mail-foundation/index.ts";
import {
  createMailTransportInMemoryFeature,
  getInbox,
} from "../../mail-transport-inmemory/index.ts";
import { createSecretsFeature } from "../../secrets/feature.ts";
import { createSecretsContext } from "../../secrets/secrets-context.ts";
import { createInMemoryTransport } from "../types.ts";

const NEWS = "app:notify:tenant-news";
const PASSWORD_RESET = "app:notify:password-reset";

const appTransport = createInMemoryTransport();
const keyedMails: { to: string; secret: string }[] = [];

const brokenProvider = defineFeature("mail-transport-broken", (r) => {
  r.requires({ features: ["mail-foundation"] });
  const plugin: MailTransportPlugin = {
    build: async () => {
      throw new Error("provider build failed");
    },
  };
  r.applyExtension({ name: MAIL_TRANSPORT_EXTENSION, entity: "broken", ...plugin });
});

// Stands in for an SMTP password: every mail is noted with the secret its transport was built from.
const keyedProvider = defineFeature("mail-transport-keyed", (r) => {
  r.requires({ features: ["mail-foundation", "secrets"] });
  const apiKey = r.secret({ name: "api.key", label: { en: "API key" }, scope: "tenant" });
  const plugin: MailTransportPlugin = {
    build: async ({ secrets }, tenantId) => {
      const secret = (await secrets?.get(tenantId, apiKey))?.reveal() ?? "none";
      return {
        send: async ({ to }) => {
          keyedMails.push({ to, secret });
        },
      };
    },
  };
  r.applyExtension({ name: MAIL_TRANSPORT_EXTENSION, entity: "keyed", ...plugin });
  return { apiKey };
});

const appNotifications = defineFeature("app", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({ name: "tenant-news", tenantTransport: true });
  r.notification({ name: "password-reset" });
  const mail = z.object({ type: z.string(), to: z.string(), immediate: z.boolean() });
  r.writeHandler(
    probeWriteHandler("send", mail, async (ctx, { type, to, immediate }) => {
      const data = { title: "Hello", body: "Body" };
      await ctx.notify?.(type, { route: { email: to }, data, immediate });
    }),
  );
});

const masterKeyProvider = createEnvMasterKeyProvider({
  env: {
    KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
    KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
  },
});

const { stack, logOf } = deliverySuite({
  features: [
    createSecretsFeature(),
    createMailFoundationFeature(),
    createMailTransportInMemoryFeature(),
    brokenProvider,
    keyedProvider,
    appNotifications,
  ],
  mailChannel: createPlainFallbackEmailFeature({
    transport: appTransport,
    tenantTransport: tenantMailTransport,
    resolveEmail: async () => null,
  }),
  jobs: "worker",
  service: ({ db, registry }) => ({
    secrets: createSecretsContext({ db, masterKeyProvider, registry }),
  }),
});

beforeEach(() => {
  appTransport.sent.length = 0;
  keyedMails.length = 0;
});

async function adminWithProvider(provider: "inmemory" | "broken" | "keyed"): Promise<SessionUser> {
  const admin = userOfNewTenant();
  const setting = { key: "mail-foundation:config:provider", value: provider };
  await stack.http.writeOk(ConfigHandlers.set, setting, admin);
  return admin;
}

async function adminWithKey(value: string): Promise<SessionUser> {
  const admin = await adminWithProvider("keyed");
  const secret = { key: keyedProvider.exports.apiKey.name, value };
  await stack.http.writeOk("secrets:write:set", secret, admin);
  return admin;
}

const sendInline = (admin: SessionUser, to: string, type = NEWS) =>
  stack.http.writeOk("app:write:send", { type, to, immediate: true }, admin);

async function sendThroughJobs(admin: SessionUser, to: string) {
  await stack.http.writeOk("app:write:send", { type: NEWS, to, immediate: false }, admin);
  await stack.drainJobs();
  const attempts = await storedEvents(stack.db, {
    tenantId: admin.tenantId,
    aggregateType: DELIVERY_ATTEMPT_AGGREGATE_TYPE,
  });
  expect(attempts.slice(-2).map(({ payload }) => payload["status"])).toEqual(["queued", "sent"]);
}

const inboxOf = ({ tenantId }: SessionUser) => getInbox(tenantId).map((mail) => mail.to);
const sentByApp = () => appTransport.sent.map((mail) => mail.to);

describe("channel-email resolves the transport per tenant", () => {
  test("two tenants with a provider each send through their own transport", async () => {
    const adminA = await adminWithProvider("inmemory");
    const adminB = await adminWithProvider("inmemory");
    await sendInline(adminA, "a@test.local");
    await sendInline(adminB, "b@test.local");

    expect(inboxOf(adminA)).toEqual(["a@test.local"]);
    expect(inboxOf(adminB)).toEqual(["b@test.local"]);
    expect(sentByApp()).toEqual([]);
  });

  test("a mail to a .invalid placeholder address is logged as skipped, never sent", async () => {
    const admin = userOfNewTenant();
    await sendInline(admin, "guest-1@guests.invalid", PASSWORD_RESET);

    expect(sentByApp()).toEqual([]);
    expect(await logOf(admin.tenantId)).toEqual(["email skipped:no_address"]);
  });

  test("a tenant without a provider falls back to the app transport", async () => {
    const admin = userOfNewTenant();
    await sendInline(admin, "c@test.local");

    expect(sentByApp()).toEqual(["c@test.local"]);
    expect(inboxOf(admin)).toEqual([]);
  });

  test("a configured but unusable provider fails the send and never falls back", async () => {
    const admin = await adminWithProvider("broken");
    await sendInline(admin, "d@test.local");

    expect(sentByApp()).toEqual([]);
    expect(await logOf(admin.tenantId)).toEqual(["email failed:send_failed"]);
  });

  test("an unflagged notification always takes the app transport", async () => {
    const withBrokenProvider = await adminWithProvider("broken");
    const withProvider = await adminWithProvider("inmemory");
    await sendInline(withBrokenProvider, "reset-d@test.local", PASSWORD_RESET);
    await sendInline(withProvider, "reset-a@test.local", PASSWORD_RESET);

    expect(sentByApp()).toEqual(["reset-d@test.local", "reset-a@test.local"]);
    expect(inboxOf(withProvider)).toEqual([]);
  });

  test("the render and send jobs resolve the transport from the job's tenant config", async () => {
    const admin = await adminWithProvider("inmemory");
    await sendThroughJobs(admin, "job@test.local");

    expect(inboxOf(admin)).toEqual(["job@test.local"]);
    expect(sentByApp()).toEqual([]);
  });

  test("a provider gets the secret of the sending tenant, inline and in jobs", async () => {
    const adminE = await adminWithKey("secret-of-tenant-e");
    const adminF = await adminWithKey("secret-of-tenant-f");
    await sendInline(adminE, "e@test.local");
    await sendInline(adminF, "f@test.local");
    await sendThroughJobs(adminF, "f-job@test.local");
    await sendThroughJobs(adminE, "e-job@test.local");

    expect(keyedMails).toEqual([
      { to: "e@test.local", secret: "secret-of-tenant-e" },
      { to: "f@test.local", secret: "secret-of-tenant-f" },
      { to: "f-job@test.local", secret: "secret-of-tenant-f" },
      { to: "e-job@test.local", secret: "secret-of-tenant-e" },
    ]);
    expect(sentByApp()).toEqual([]);
  });
});
