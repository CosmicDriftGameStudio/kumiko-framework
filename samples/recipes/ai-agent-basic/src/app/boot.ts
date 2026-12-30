// @runtime dev

import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createDeliveryTestContext } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { type RunDevAppOptions, runDevApp } from "@cosmicdrift/kumiko-dev-server";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { COMPANY_NAME } from "../company-profile.ts";
import { serviceDeskServerFeatures } from "../mount.ts";
import {
  SERVICE_DESK_ADMIN_EMAIL,
  SERVICE_DESK_ADMIN_PASSWORD,
  SERVICE_DESK_TENANT_ID,
} from "./constants.ts";
import { seedServiceDesk } from "./seed.ts";

// Screens the mounted features bring along and this small demo leaves out of its menu.
const HIDDEN_NAV_ENTRIES: ReadonlySet<string> = new Set([
  "tenant:nav:members",
  "cap-counter:nav:cap-list",
  "ai-foundation:nav:platform-standard-models",
  "ai-foundation:nav:platform",
  "ai-foundation:nav:ai-calls",
  "ai-pipeline:nav:goldens",
  "ai-agent:nav:my-permissions",
  "ai-agent:nav:permissions",
  "delivery:nav:delivery-log",
  "delivery:nav:delivery-blocked",
  "delivery:nav:delivery-holds",
  "document-designer:nav:platform-templates",
  "jobs:nav:job-runs",
  "jobs:nav:event-consumers",
  "sessions:nav:session-list",
  "audit:nav:token-access",
  "audit:nav:audit-log",
  "audit:nav:audit-log-all-tenants",
]);

export type ServiceDeskBootOptions = {
  readonly mockProviderFeature?: FeatureDefinition;
  readonly extraFeatures?: readonly FeatureDefinition[];
  readonly extraRoutes?: RunDevAppOptions["extraRoutes"];
};

export async function bootServiceDesk({
  mockProviderFeature,
  extraFeatures = [],
  extraRoutes = [],
}: ServiceDeskBootOptions = {}): Promise<void> {
  await runDevApp({
    // The jobs feature runs the event-triggered ai-foundation jobs, e.g. the reset of a tenant's
    // model rows after a switch to a platform connection.
    features: [
      ...serviceDeskServerFeatures(mockProviderFeature).filter(
        (feature) => feature.name !== "config" && feature.name !== "tenant",
      ),
      createJobsFeature(),
      // Records every privileged access of the framework; without it each one is a warning in the log.
      createAuditFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      ...extraFeatures,
    ],
    port: Number.parseInt(process.env["PORT"] ?? "4190", 10),
    clientEntry: "./src/app/client.tsx",
    htmlPath: "./public/index.html",
    watchDirs: ["./src", "../../../packages/*/src"],
    extraContext: (deps) => createDeliveryTestContext(deps),
    appOverrides: { "ai-foundation:config:text-connection": "mock" },
    extraRoutes,
    validateBootOptions: { navAllowlistExempt: HIDDEN_NAV_ENTRIES },
    auth: {
      admin: {
        email: SERVICE_DESK_ADMIN_EMAIL,
        password: SERVICE_DESK_ADMIN_PASSWORD,
        displayName: "Service Desk Admin",
        memberships: [
          {
            tenantId: SERVICE_DESK_TENANT_ID,
            tenantKey: "service-desk",
            tenantName: COMPANY_NAME,
            roles: ["Admin", "TenantAdmin"],
          },
        ],
      },
    },
    seeds: [seedServiceDesk],
  });
}
