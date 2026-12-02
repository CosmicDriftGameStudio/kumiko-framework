import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { readFeatureExportFn } from "../shared/index.ts";
import type { AuthPasskeyFeatureOptions } from "./config.ts";

// Typed reader for what a mounted auth-passkey feature exposes on its untyped exports, so a
// login-options listing can tell whether passkeys are on without importing feature internals.
export function passkeyOptionsFromFeature(
  feature: FeatureDefinition,
): AuthPasskeyFeatureOptions | undefined {
  const reader = readFeatureExportFn<() => AuthPasskeyFeatureOptions>(feature, "passkeyOptions");
  return reader?.();
}
