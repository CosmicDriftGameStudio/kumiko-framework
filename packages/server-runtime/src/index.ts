// Public API for Kumiko's production-server boot. Symmetric with
// runDevApp (kumiko-dev-server), but without Dev/Scaffold/Codegen
// tooling (ts-morph) as a dependency, so production apps do not pull
// development tooling into their node_modules.

export { type BillingBootOption, resolveBillingOption } from "./boot-options/billing-option.ts";
export type {
  DemoAccountEntry,
  DemoAccountRole,
  DemoModeNotice,
  DemoModeOption,
  DemoModePayload,
} from "./boot-options/demo-mode.ts";
export {
  buildDemoModeRoute,
  withDemoReadOnlyFetch,
} from "./boot-options/demo-mode.ts";
export {
  type FeatureTogglesBinding,
  type FeatureTogglesWiring,
  resolveFeatureTogglesOption,
} from "./boot-options/feature-toggles-option.ts";
export type {
  FileStorageBootOption,
  FileStorageProviderName,
} from "./boot-options/file-storage-option.ts";
export type { KmsMode } from "./boot-options/kms-mode.ts";
export {
  type MailBootOption,
  type MailRecipientScope,
  resolveStoredUserEmail,
} from "./boot-options/mail-option.ts";
export { withBootOptionEnvBlocks } from "./boot-options/option-env-schema.ts";
export {
  buildPreviewLoginConfig,
  type PreviewLoginOption,
} from "./boot-options/preview-login-option.ts";
export type { SignalsOption } from "./boot-options/process-signals.ts";
export { productionKmsMode } from "./boot-options/prod-boot-defaults.ts";
export {
  type BootOptionFields,
  type BootOptionWiring,
  isSeedFnList,
  rejectRemovedEffectiveFeatures,
  resolveBootOptionWiring,
} from "./boot-options/resolve-boot-options.ts";
export type { ProdSeedsConfig, ProdSeedTenant } from "./boot-options/seed-shortcuts.ts";
export { assertStackBootRequirements } from "./boot-options/stack-boot-requirements.ts";
export {
  type BundledAssetDeclaration,
  type BundledAssetOptions,
  readBundledAsset,
  resolveBundledAsset,
} from "./bundled-assets.ts";
export { type ComposeFeaturesOptions, composeFeatures } from "./compose-features.ts";
export { type DiskFileRouteOptions, diskFileRoute } from "./disk-file-route.ts";
export {
  type FatalErrorHandlersOptions,
  installFatalErrorHandlers,
} from "./fatal-error-handlers.ts";
export type { RateLimitOption } from "./rate-limit-defaults.ts";
export type { RunBootstrapOptions } from "./run-bootstrap.ts";
export { runBootstrap } from "./run-bootstrap.ts";
export type {
  AccountUnlockSetup,
  EmailVerificationSetup,
  HostDispatchFn,
  InviteSetup,
  PageHeadMeta,
  PageHeadResolver,
  PageHeadSystemQuery,
  PasswordResetSetup,
  ProdAppHandle,
  ProdKeyedSeed,
  ProdSeedDeps,
  ProdSeedEntry,
  ProdSeedFn,
  RunProdAppAuthOptions,
  RunProdAppOptions,
  SignupSetup,
} from "./run-prod-app.ts";
export { parseRunMode, requireEnv, runProdApp } from "./run-prod-app.ts";
export type {
  RunWorkerAppOptions,
  WorkerAppHandle,
  WorkerWireDeps,
} from "./run-worker-app.ts";
export { runWorkerApp } from "./run-worker-app.ts";
export type { CspExtension, CspOption, SecurityHeadersOption } from "./security-headers.ts";
export { buildDefaultCsp, ZOD_JITLESS_BANNER } from "./security-headers.ts";
export { makeSeedCreateFileRef, type SeedCreateFileRef } from "./seed-dispatcher.ts";
export { type StaticHtmlPage, writeStaticHtmlPages } from "./static-html-pages.ts";
