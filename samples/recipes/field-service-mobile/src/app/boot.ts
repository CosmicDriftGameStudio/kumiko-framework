// @runtime dev

import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import { type RunDevAppOptions, runDevApp } from "@cosmicdrift/kumiko-dev-server";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import type { PwaOptions } from "@cosmicdrift/kumiko-server-runtime/pwa";
import { fieldServiceServerFeatures } from "../mount.ts";
import {
  FIELD_SERVICE_ADMIN_EMAIL,
  FIELD_SERVICE_ADMIN_NAME,
  FIELD_SERVICE_ADMIN_PASSWORD,
  FIELD_SERVICE_TENANT_ID,
} from "./constants.ts";
import { seedFieldServiceDemo } from "./seed.ts";

const pwa: PwaOptions = {
  name: "Field service",
  shortName: "Field",
  themeColor: "#0f766e",
  backgroundColor: "#ffffff",
  icons: [
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    {
      src: "/icons/icon-maskable-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
  ],
};

export type FieldServiceBootOptions = {
  readonly mockProviderFeature?: FeatureDefinition;
  readonly extraFeatures?: readonly FeatureDefinition[];
  readonly extraRoutes?: RunDevAppOptions["extraRoutes"];
};

export async function bootFieldService({
  mockProviderFeature,
  extraFeatures = [],
  extraRoutes = [],
}: FieldServiceBootOptions = {}): Promise<void> {
  await runDevApp({
    features: [
      ...fieldServiceServerFeatures(mockProviderFeature).filter(
        (feature) => feature.name !== "config" && feature.name !== "tenant",
      ),
      createJobsFeature(),
      ...extraFeatures,
    ],
    port: Number.parseInt(process.env["PORT"] ?? "4192", 10),
    clientEntry: "./src/app/client.tsx",
    htmlPath: "./public/index.html",
    watchDirs: ["./src", "../../../../packages/*/src"],
    pwa,
    appOverrides: { "ai-foundation:config:text-connection": "mock" },
    extraRoutes,
    auth: {
      admin: {
        email: FIELD_SERVICE_ADMIN_EMAIL,
        password: FIELD_SERVICE_ADMIN_PASSWORD,
        displayName: FIELD_SERVICE_ADMIN_NAME,
        memberships: [
          {
            tenantId: FIELD_SERVICE_TENANT_ID,
            tenantKey: "field-service",
            tenantName: "Kaltwerk Service",
            roles: ["Admin", "TenantAdmin"],
          },
        ],
      },
    },
    seeds: [seedFieldServiceDemo],
  });
}
