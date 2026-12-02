import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { readFeatureExportFn } from "../shared/index.ts";
import type { MfaCodeVerifier } from "./mfa-code-verifier.ts";
import type { MfaStatusChecker } from "./mfa-status-checker.ts";
import type { MfaTokenSecretsEnv } from "./token-secrets.ts";
import type { MfaFactor } from "./web/constants.ts";

// Typed readers for what a mounted auth-mfa feature exposes on its untyped
// exports; the boot runners and other features wire through these.

// Reads the eagerly-built `checkMfaStatus` off a mounted auth-mfa feature's
// exports — no bind-setter needed (see the comment where it's built).
export function mfaStatusCheckerFromFeature(
  feature: FeatureDefinition,
): MfaStatusChecker | undefined {
  return readFeatureExportFn<MfaStatusChecker>(feature, "checkMfaStatus");
}

// Reads the eagerly-built `verifyMfaCode` off a mounted auth-mfa feature's
// exports — personal-access-tokens wires this in as its optional
// mfaVerifier (re-auth gate for minting a token). Same no-bind-setter
// reasoning as checkMfaStatus above.
export function mfaVerifierFromFeature(feature: FeatureDefinition): MfaCodeVerifier | undefined {
  return readFeatureExportFn<MfaCodeVerifier>(feature, "verifyMfaCode");
}

export type BindMfaTokenSecrets = (masterSecret: string, env: MfaTokenSecretsEnv) => void;

// Reads the token-secret binder off a mounted auth-mfa feature's exports.
// run{Prod,Dev}App and setupTestStack call it with the JWT secret once the
// env is validated, so a dry run never needs the master secret.
export function bindMfaTokenSecretsFromFeature(
  feature: FeatureDefinition,
): BindMfaTokenSecrets | undefined {
  return readFeatureExportFn<BindMfaTokenSecrets>(feature, "bindTokenSecrets");
}

// The `factors` the mounted auth-mfa feature resolved, so account-security
// derives its panels from the one place the app sets them.
export function mfaFactorsFromFeature(
  feature: FeatureDefinition,
): readonly MfaFactor[] | undefined {
  return readFeatureExportFn<() => readonly MfaFactor[]>(feature, "mfaFactors")?.();
}
