// Marketing consent at the signup: the ticked box travels with the token, and only a confirmed
// address records the proof and the notification opt-ins.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { PASSWORD } from "../../__tests__/account-stage.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import type { AuthEmailPasswordOptions } from "../feature-options.ts";
import { storePendingSignupConsent } from "../signup-consent.ts";
import { authStackForSuite, SIGNUP, unusedEmail } from "./auth-stage.ts";

const PROMO_TYPE = "consent-probe:notify:news";
const CONSENT_GIVEN = "auth-email-password:event:signup-marketing-consent-given";
const TICKED = { marketingConsent: true, source: "web" };

const consentProbe = defineFeature("consent-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({ name: "news", requiresOptIn: true, unsubscribe: true });
});

function stageWith(options: Pick<AuthEmailPasswordOptions, "signupConsent">) {
  const stage = authStackForSuite({
    mails: true,
    features: [consentProbe],
    auth: { signup: SIGNUP, ...options },
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  });
  const { stack, post, signupToken } = stage;
  async function confirmed(token: string): Promise<{ id: string; tenantId: string }> {
    const response = await post("signup-confirm", { token, password: PASSWORD });
    expect(response.status).toBe(200);
    return (await response.json()).user;
  }
  return {
    ...stage,
    confirmed,
    signUp: async (choices: object) => confirmed(await signupToken(unusedEmail(), choices)),
    proofsOf: ({ tenantId }: { tenantId: string }) =>
      storedEvents(stack.db, { type: CONSENT_GIVEN, tenantId }),
    /** Every proof and every preference there is, whoever they belong to. */
    recorded: async () => ({
      proofs: await storedEvents(stack.db, { type: CONSENT_GIVEN }),
      preferences: await selectMany(stack.db, notificationPreferencesTable),
    }),
    optInsOf: async ({ id: userId }: { id: string }) =>
      (await selectMany(stack.db, notificationPreferencesTable, { userId }))
        .filter((row) => row["enabled"] === true && row["channel"] === "email")
        .map((row) => row["notificationType"]),
  };
}

const proofWith = (payload: object) =>
  expect.objectContaining({ payload: expect.objectContaining(payload) });

describe("with a consent box", () => {
  const { stack, sentMails, signupToken, mailedToken, confirmed, signUp, ...records } = stageWith({
    signupConsent: { notificationTypes: [PROMO_TYPE] },
  });
  const { proofsOf, optInsOf, recorded } = records;

  test("ticking it is named in the mail, and proven and opted in once confirmed", async () => {
    const user = await signUp({ marketingConsent: true, source: "app" });

    expect(sentMails[0]?.text).toContain("You agreed to receive tips and offers by email");
    expect(await proofsOf(user)).toEqual([
      expect.objectContaining({
        createdBy: user.id,
        // The confirm route is public, so the framework stamps the channel itself.
        metadata: expect.objectContaining({ channel: "ui" }),
        payload: expect.objectContaining({
          userId: user.id,
          tenantId: user.tenantId,
          source: "app",
          labelKey: "auth.signup.marketingConsent",
          notificationTypes: [PROMO_TYPE],
          locale: expect.any(String),
        }),
      }),
    ]);
    expect(await optInsOf(user)).toEqual([PROMO_TYPE]);
  });

  test("the proof has the language of the visitor, not that of the mail", async () => {
    // There is no mail in "pl", so the mail falls back.
    const payload = { email: unusedEmail(), ...TICKED };
    const headers = { "x-locale": "pl" };
    await stack.http.raw("POST", "/api/auth/signup-request", payload, headers);
    const user = await confirmed(mailedToken());
    expect(await proofsOf(user)).toEqual([proofWith({ locale: "pl" })]);
  });

  test("the proof has the text of the time of the request, not the current one", async () => {
    const token = await signupToken(unusedEmail(), TICKED);
    // As if the app had changed its consent option between request and confirmation.
    await storePendingSignupConsent(stack.redis.redis, {
      token,
      consent: {
        source: "web",
        labelKey: "old.signup.consentText",
        notificationTypes: [PROMO_TYPE, "dropped:notify:gone"],
        locale: "en",
      },
      ttlSeconds: 600,
    });
    const user = await confirmed(token);
    expect(await proofsOf(user)).toEqual([
      proofWith({ labelKey: "old.signup.consentText", notificationTypes: [PROMO_TYPE] }),
    ]);
    expect(await optInsOf(user)).toEqual([PROMO_TYPE]);
  });

  test("not ticking it records nothing and is not in the mail", async () => {
    const before = await recorded();
    await signUp({ marketingConsent: false, source: "web" });
    expect(sentMails[0]?.text).not.toContain("tips and offers");
    expect(await recorded()).toEqual(before);
  });

  test("ticking it without a source records nothing", async () => {
    const before = await recorded();
    await signUp({ marketingConsent: true });
    expect(await recorded()).toEqual(before);
  });

  test("ticking it records nothing while the link is not confirmed", async () => {
    const before = await recorded();
    await signupToken(unusedEmail(), TICKED);
    expect(await recorded()).toEqual(before);
  });
});

describe("without a consent box", () => {
  const { sentMails, signUp, recorded } = stageWith({});

  test("a ticked one in the request is ignored", async () => {
    await signUp(TICKED);
    expect(sentMails[0]?.text).not.toContain("tips and offers");
    expect(await recorded()).toEqual({ proofs: [], preferences: [] });
  });
});

describe("with a consent box that has its own text", () => {
  const labelKey = "shop.signup.promoConsent";
  const { signupStatus, signUp, proofsOf } = stageWith({
    signupConsent: { notificationTypes: [PROMO_TYPE], labelKey },
  });

  test("the status offers that text and the proof has it", async () => {
    expect(await signupStatus()).toMatchObject({ marketingConsent: { labelKey } });
    expect(await proofsOf(await signUp(TICKED))).toEqual([proofWith({ labelKey })]);
  });
});
