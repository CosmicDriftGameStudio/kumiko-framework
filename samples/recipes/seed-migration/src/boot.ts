import { join } from "node:path";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import {
  type RunProdAppOptions,
  runProdApp,
} from "@cosmicdrift/kumiko-server-runtime/run-prod-app";

// #region boot
const features = [createConfigFeature(), createUserFeature(), createTenantFeature()];

export function bootApp(options: Omit<RunProdAppOptions, "features" | "envSchema" | "seedsDir">) {
  return runProdApp({
    ...options,
    features,
    envSchema: composeEnvSchema({ features }),
    // Pending files in this folder run once, during boot.
    seedsDir: join(import.meta.dir, "../seeds"),
  });
}
// #endregion boot
