import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { buildConfigFeatureSchema } from "../build-config-feature-schema.ts";
import { createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import type { AccessRule } from "../types/handlers.ts";
import { screenOf, stubWrite } from "./boot-fixtures.ts";

// buildConfigFeatureSchema treats secrets as mounted when "secrets:write:set" exists.
function secretsWithAccess(access: AccessRule) {
  return defineFeature("secrets", (r) => {
    r.writeHandler(
      stubWrite("set", {
        schema: z.object({ key: z.string(), value: z.string() }),
        access,
        data: null,
      }),
    );
  });
}
const secretsFeature = (roles: readonly string[] = ["TenantAdmin", "Admin", "SystemAdmin"]) =>
  secretsWithAccess({ roles: [...roles] });

type SecretOptions = Parameters<FeatureRegistrar<string>["secret"]>[0];

const apiKey = (rest: Partial<SecretOptions> = {}): SecretOptions => ({
  name: "apiKey",
  label: { en: "Stripe API Key" },
  scope: "tenant",
  ...rest,
});

function stripeWith(...secrets: SecretOptions[]) {
  return defineFeature("stripe", (r) => {
    for (const secret of secrets) r.secret(secret);
  });
}

const build = (...features: Parameters<typeof createRegistry>[0]) =>
  buildConfigFeatureSchema(createRegistry(features));
const secretsScreen = (schema: ReturnType<typeof build>) =>
  screenOf(schema.screens, "secrets", "secretsEdit");
const navById = (schema: ReturnType<typeof build>, id: string) =>
  schema.navs.find((nav) => nav.id === id);
const webhook: SecretOptions = {
  name: "webhookSecret",
  label: { en: "Stripe Webhook Secret" },
  scope: "tenant",
};

describe("buildConfigFeatureSchema — secrets field-id collisions", () => {
  test("hyphenated feature name + secret key colliding on one field id throws", () => {
    const hyphenated = defineFeature("a-b", (r) => {
      r.secret({ name: "c", label: { en: "C" }, scope: "tenant" });
    });
    const plain = defineFeature("a", (r) => {
      r.secret({ name: "bC", label: { en: "B C" }, scope: "tenant" });
    });
    expect(() => build(secretsFeature(), hyphenated, plain)).toThrow(
      /both resolve to field id "a-b-c"/,
    );
  });
});

describe("buildConfigFeatureSchema — secrets derivation", () => {
  test("mounted secrets feature + declared r.secret() yields exactly one secretsEdit screen", () => {
    const stripe = stripeWith(apiKey({ required: true }), {
      ...webhook,
      hint: { en: "Found in the Stripe dashboard" },
    });
    const schema = build(secretsFeature(), stripe);

    expect(schema.screens.filter((s) => s.type === "secretsEdit")).toHaveLength(1);
    const screen = secretsScreen(schema);
    expect(screen.secretKeys).toEqual({
      "stripe-api-key": "stripe:secret:api-key",
      "stripe-webhook-secret": "stripe:secret:webhook-secret",
    });
    expect(screen.fieldLabels).toEqual({
      "stripe-api-key": "config.secret.stripe.api-key.label",
      "stripe-webhook-secret": "config.secret.stripe.webhook-secret.label",
    });
    expect(screen.fieldHints).toEqual({
      "stripe-webhook-secret": "config.secret.stripe.webhook-secret.hint",
    });
    expect(screen.requiredFields).toEqual(["stripe-api-key"]);
    expect(schema.translations).toEqual({
      "config.secret.stripe.api-key.label": { en: "Stripe API Key" },
      "config.secret.stripe.webhook-secret.label": { en: "Stripe Webhook Secret" },
      "config.secret.stripe.webhook-secret.hint": { en: "Found in the Stripe dashboard" },
    });
  });

  test("fieldAccess carries writeRoles for exactly the keys that declare them", () => {
    const stripe = stripeWith(apiKey({ writeRoles: ["SystemAdmin"] }), webhook);
    const screen = secretsScreen(build(secretsFeature(), stripe));
    expect(screen.fieldAccess).toEqual({ "stripe-api-key": { roles: ["SystemAdmin"] } });
  });

  test("no key with writeRoles leaves fieldAccess off the screen entirely", () => {
    const screen = secretsScreen(build(secretsFeature(), stripeWith(apiKey())));
    expect("fieldAccess" in screen).toBe(false);
  });

  test("sections group by feature; title only when '<feature>.settings' is translated", () => {
    const stripe = defineFeature("stripe", (r) => {
      r.translations({ keys: { "stripe.settings": { en: "Stripe" } } });
      r.secret(apiKey());
    });
    const mailer = defineFeature("mailer", (r) => {
      r.secret({ name: "smtpPassword", label: { en: "SMTP Password" }, scope: "tenant" });
    });
    const screen = secretsScreen(build(secretsFeature(), stripe, mailer));

    expect(screen.sections).toEqual([
      { fields: ["mailer-smtp-password"] },
      { title: "stripe.settings", fields: ["stripe-api-key"] },
    ]);
    expect(screen.sections.some((s) => "title" in s && s.title === "mailer.settings")).toBe(false);
  });

  test("audience-tenant nav + settings workspace arise from secrets alone", () => {
    const schema = build(secretsFeature(), stripeWith(apiKey()));

    expect(navById(schema, "audience-tenant")).toBeDefined();
    expect(navById(schema, "secrets")?.parent).toBe("audience-tenant");
    expect(navById(schema, "secrets")?.screen).toBe("secrets");
    expect(schema.workspace).toBeDefined();
    expect(schema.workspace?.navMembers).toContain("config:nav:secrets");
  });

  test("screen and nav access mirror secrets:write:set, including custom roles", () => {
    const customRoles = ["BillingOps"];
    const schema = build(secretsFeature(customRoles), stripeWith(apiKey()));

    expect(secretsScreen(schema).access).toEqual({ roles: customRoles });
    expect(navById(schema, "secrets")?.access).toEqual({ roles: customRoles });
    expect(navById(schema, "audience-tenant")?.access).toEqual({ roles: customRoles });
  });

  const billing = defineFeature("billing", (r) => {
    r.config({
      keys: { apiKey: createTenantConfig("text", { mask: { title: "billing.api-key" } }) },
    });
    r.secret({ name: "apiKey", label: { en: "Billing API Key" }, scope: "tenant" });
  });
  const audienceAccess = (access: AccessRule) =>
    navById(build(secretsWithAccess(access), billing), "audience-tenant")?.access;

  test("audience nav union keeps a granted openToAll's own reason", () => {
    const reason = "billing key rotation is safe for any signed-in tenant member";
    expect(audienceAccess({ openToAll: { reason } })).toEqual({ openToAll: { reason } });
  });

  test("audience nav union ignores a malformed openToAll — falls back to the role union", () => {
    expect(audienceAccess({ openToAll: {} } as unknown as AccessRule)).toEqual({
      roles: ["TenantAdmin", "Admin", "SystemAdmin"],
    });
  });

  test("declared secrets without a mounted secrets feature yield no screen and no nav", () => {
    const schema = build(stripeWith(apiKey()));
    expect(schema.screens).toHaveLength(0);
    expect(schema.navs).toHaveLength(0);
  });

  test("generated screen is JSON-safe (no leaked SecretKeyDefinition.redact function)", () => {
    const stripe = stripeWith(apiKey({ redact: (plaintext) => `${plaintext.slice(0, 3)}...` }));
    const screen = secretsScreen(build(secretsFeature(), stripe));
    expect(JSON.parse(JSON.stringify(screen))).toEqual(screen);
  });
});
