// Managed config — one declaration provisions everything a config key needs.
//
// Two keys, two backings, two scopes — same declarative surface:
//
//   payment-api-key  scope:"system"  backing:"secrets"   platform-owned secret
//     → stored envelope-encrypted in the secrets store (system tenant), masked
//       in every query, revealed only for the owning feature's ctx.config read.
//
//   smtp-host        scope:"tenant"  (config, plain)      per-tenant override
//     → platform default (env/system-row) that a tenant admin can override;
//       cascade resolves tenant-row → system-row → default.
//
// `mask` makes each key surface in the self-populating settings hub without a
// hand-written r.screen / r.nav. `env` wires the platform default from an
// environment variable at boot (runProdApp) — no manual AppConfigOverrides map.

import {
  access,
  type ConfigKeyHandle,
  createSystemConfig,
  createTenantConfig,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

const FEATURE = "integrations";

export const paymentApiKeyHandle: ConfigKeyHandle<"text"> = {
  name: `${FEATURE}:config:payment-api-key`,
  type: "text",
};

export const smtpHostHandle: ConfigKeyHandle<"text"> = {
  name: `${FEATURE}:config:smtp-host`,
  type: "text",
};

// What the sweep job saw per tenant; the test reads it because a job has no response.
export const smtpHostsSeen = new Map<string, unknown>();

export const integrationsFeature = defineFeature(FEATURE, (r) => {
  r.requires({ features: ["config"] });
  // A job of a system-scope feature may read the config of any tenant (each read is audited);
  // a job outside r.systemScope() only has ctx.config for its own tenant.
  r.systemScope();
  // backing:"secrets" stores payment-api-key in the secrets envelope, which
  // the secrets feature provisions — declare the dependency so registry-build
  // enforces it instead of leaving a consumer to discover the missing
  // tenant_secrets table at runtime.
  r.requires({ features: ["secrets"] });

  r.config({
    keys: {
      // System-only secret: backing:"secrets" routes storage to the secrets
      // envelope (KEK rotation + audit-on-read), never config_values. The
      // boot-guard rejects backing:"secrets" on any non-system scope.
      "payment-api-key": createSystemConfig("text", {
        backing: "secrets",
        write: access.systemAdmin,
        read: access.admin,
        mask: { title: "integrations.payment-api-key", icon: "credit-card", order: 1 },
      }),
      // Tenant override with a platform default. env seeds the default from
      // SMTP_HOST at boot; a tenant admin overrides it per tenant.
      "smtp-host": createTenantConfig("text", {
        env: "SMTP_HOST",
        default: "smtp.platform.example",
        write: access.roles("SystemAdmin", "Admin"),
        read: access.admin,
        // compact: the generated screen drops origin icons and accent bars; section: groups the key under its own titled section.
        mask: {
          title: "integrations.smtp-host",
          icon: "mail",
          order: 2,
          compact: true,
          section: "integrations.mail",
        },
      }),
      // multiline: the generated screen shows a multi-line input, so the signature keeps its line breaks.
      "mail-signature": createTenantConfig("text", {
        default: "",
        mask: {
          title: "integrations.mail-signature",
          icon: "mail",
          order: 3,
          section: "integrations.mail",
          multiline: true,
        },
      }),
    },
  });

  // Internal-read probe: the owning feature reads its own secrets-backed key
  // via ctx.config and receives the revealed plaintext, never the mask.
  r.queryHandler({
    name: "peek-payment-key",
    schema: z.object({}),
    handler: async (_query, ctx) => {
      if (!ctx.config) throw new Error("ctx.config not wired");
      return { value: await ctx.config(paymentApiKeyHandle) };
    },
    access: { roles: ["SystemAdmin"] },
  });

  // Reads the effective smtp-host of each listed tenant in one run, e.g. a nightly mail audit.
  r.job({
    name: "smtp-host-sweep",
    trigger: { manual: true },
    handler: async (payload, ctx) => {
      const tenantIds = Array.isArray(payload["tenantIds"]) ? payload["tenantIds"] : [];
      const configFor = ctx.tenants?.config;
      if (!configFor) throw new Error("ctx.tenants.config needs r.systemScope()");
      for (const tenantId of tenantIds) {
        if (typeof tenantId !== "string") continue;
        smtpHostsSeen.set(tenantId, await configFor(tenantId)(smtpHostHandle));
      }
    },
  });

  r.translations({
    keys: {
      "integrations.settings": { de: "Integrationen", en: "Integrations" },
      "integrations.payment-api-key": { de: "Zahlungs-API-Schlüssel", en: "Payment API Key" },
      "integrations.smtp-host": { de: "SMTP-Server", en: "SMTP Host" },
      "integrations.mail-signature": { de: "E-Mail-Signatur", en: "Mail signature" },
      "integrations.mail": { de: "E-Mail-Versand", en: "Mail delivery" },
    },
  });
});
