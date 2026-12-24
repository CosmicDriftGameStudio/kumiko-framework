import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import type { AccessRule } from "../types/handlers.ts";
import { buildHub, idsOf, secretsFeature } from "./_schema-fixtures.ts";
import { screenOf } from "./boot-fixtures.ts";

type SecretOptions = Parameters<FeatureRegistrar["secret"]>[0];
type Hub = ReturnType<typeof buildHub>;

const secret = (name: string, en: string, rest: Partial<SecretOptions> = {}): SecretOptions => ({
  name,
  label: { en },
  scope: "tenant",
  ...rest,
});
const withSecrets = (name: string, ...secrets: SecretOptions[]) =>
  defineFeature(name, (r) => {
    for (const declared of secrets) r.secret(declared);
  });

const apiKey = secret("apiKey", "Stripe API Key");
const webhook = secret("webhookSecret", "Stripe Webhook Secret");
const secretsScreen = (hub: Hub) => screenOf(hub.screens, "secrets", "secretsEdit");
const screenFor = (...secrets: SecretOptions[]) =>
  secretsScreen(buildHub(secretsFeature(), withSecrets("stripe", ...secrets)));
const navById = (hub: Hub, id: string) => hub.navs.find((nav) => nav.id === id);

describe("buildConfigFeatureSchema — secrets derivation", () => {
  test("hyphenated feature name + secret key colliding on one field id throws", () => {
    const hyphenated = withSecrets("a-b", secret("c", "C"));
    const plain = withSecrets("a", secret("bC", "B C"));
    expect(() => buildHub(secretsFeature(), hyphenated, plain)).toThrow(
      /both resolve to field id "a-b-c"/,
    );
  });

  test("mounted secrets feature + declared r.secret() yields exactly one secretsEdit screen", () => {
    const hint = { en: "Found in the Stripe dashboard" };
    const stripe = withSecrets("stripe", { ...apiKey, required: true }, { ...webhook, hint });
    const hub = buildHub(secretsFeature(), stripe);

    expect(hub.screens).toMatchObject([
      {
        type: "secretsEdit",
        secretKeys: {
          "stripe-api-key": "stripe:secret:api-key",
          "stripe-webhook-secret": "stripe:secret:webhook-secret",
        },
        fieldLabels: {
          "stripe-api-key": "config.secret.stripe.api-key.label",
          "stripe-webhook-secret": "config.secret.stripe.webhook-secret.label",
        },
        requiredFields: ["stripe-api-key"],
      },
    ]);
    expect(secretsScreen(hub).fieldHints).toEqual({
      "stripe-webhook-secret": "config.secret.stripe.webhook-secret.hint",
    });
    expect(hub.translations).toEqual({
      "config.secret.stripe.api-key.label": { en: "Stripe API Key" },
      "config.secret.stripe.webhook-secret.label": { en: "Stripe Webhook Secret" },
      "config.secret.stripe.webhook-secret.hint": hint,
    });
  });

  test("fieldAccess carries writeRoles for exactly the keys that declare them", () => {
    expect(screenFor({ ...apiKey, writeRoles: ["SystemAdmin"] }, webhook).fieldAccess).toEqual({
      "stripe-api-key": { roles: ["SystemAdmin"] },
    });
    expect(screenFor(apiKey)).not.toHaveProperty("fieldAccess");
  });

  test("sections group by feature; title only when '<feature>.settings' is translated", () => {
    const stripe = defineFeature("stripe", (r) => {
      r.translations({ keys: { "stripe.settings": { en: "Stripe" } } });
      r.secret(apiKey);
    });
    const mailer = withSecrets("mailer", secret("smtpPassword", "SMTP Password"));
    expect(secretsScreen(buildHub(secretsFeature(), stripe, mailer)).sections).toEqual([
      { fields: ["mailer-smtp-password"] },
      { title: "stripe.settings", fields: ["stripe-api-key"] },
    ]);
  });

  test("nav and workspace arise from secrets alone, gated like secrets:write:set", () => {
    const access = { roles: ["BillingOps"] };
    const hub = buildHub(secretsFeature(access), withSecrets("stripe", apiKey));

    expect(secretsScreen(hub).access).toEqual(access);
    expect(navById(hub, "audience-tenant")?.access).toEqual(access);
    expect(navById(hub, "secrets")).toMatchObject({
      parent: "audience-tenant",
      screen: "secrets",
      access,
    });
    expect(hub.workspace?.navMembers).toContain("config:nav:secrets");
  });

  const granted = { openToAll: { reason: "key rotation is safe for any signed-in member" } };
  test.each<[string, AccessRule, AccessRule]>([
    ["keeps a granted openToAll's own reason", granted, granted],
    [
      "ignores a malformed openToAll and falls back to the role union",
      { openToAll: {} } as unknown as AccessRule,
      { roles: ["TenantAdmin", "Admin", "SystemAdmin"] },
    ],
  ])("audience nav union %s", (_name, setAccess, expected) => {
    const billing = defineFeature("billing", (r) => {
      const mask = { title: "billing.api-key" };
      r.config({ keys: { apiKey: createTenantConfig("text", { mask }) } });
      r.secret(apiKey);
    });
    const hub = buildHub(secretsFeature(setAccess), billing);
    expect(navById(hub, "audience-tenant")?.access).toEqual(expected);
  });

  test("declared secrets without a mounted secrets feature yield no screen and no nav", () => {
    const hub = buildHub(withSecrets("stripe", apiKey));
    expect([idsOf(hub.screens), idsOf(hub.navs)]).toStrictEqual([[], []]);
  });

  test("generated screen is JSON-safe (no leaked SecretKeyDefinition.redact function)", () => {
    const screen = screenFor({ ...apiKey, redact: (value) => `${value.slice(0, 3)}...` });
    expect(JSON.parse(JSON.stringify(screen))).toEqual(screen);
  });
});
