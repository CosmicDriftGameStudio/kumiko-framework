import { expect, test } from "bun:test";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createRegistry, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { letterFeatures } from "../mount.ts";

test("the mounted letter features boot and offer the simulator and LetterXpress", () => {
  const features = [
    createConfigFeature(),
    createTenantFeature(),
    createComplianceProfilesFeature(),
    createTenantLifecycleFeature(),
    createFilesFeature(),
    createCapCounterFeature(),
    createSecretsFeature(),
    ...letterFeatures,
  ];
  validateBoot(features, { env: { FILE_STORAGE_PROVIDER: "inmemory" } });
  const providers = createRegistry(features)
    .getExtensionUsages("letterProvider")
    .map((usage) => usage.entityName);
  expect(providers.sort()).toEqual(["inmemory", "letterxpress"]);
});
