import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  createConnectorRoutes,
  createConnectorsFeature,
} from "@cosmicdrift/kumiko-bundled-features/connectors";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { runProdApp } from "@cosmicdrift/kumiko-server-runtime";

const features = [
  createComplianceProfilesFeature(),
  createAuthFoundationFeature(),
  createSessionsFeature(),
  createTenantLifecycleFeature(),
  createFileFoundationFeature(),
  createFilesFeature(),
  createConnectorsFeature(),
];

// #region run
await runProdApp({
  features,
  envSchema: composeEnvSchema({ features }),
  extraRoutes: createConnectorRoutes(), // /connectors/v1/..., outside /api
  fileStorage: { provider: "auto" }, // S3 from env; in memory outside production
  auth: {}, // your login options; auth mounts config, user and tenant
  // keep your own KMS and env options
});
// #endregion run
