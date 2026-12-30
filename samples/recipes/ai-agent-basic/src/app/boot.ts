// @runtime dev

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
