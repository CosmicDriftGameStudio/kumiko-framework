// Framework/pipeline stays bundled-features-free, so this can't import the
// `tenant` feature — the literal below IS the coupling to its `timezone`
// config key. Renaming that key (or the "tenant" feature name) must update
// this constant too; tenant-timezone-boot.integration.test.ts boots the real
// createTenantFeature() and would catch a drift.
export const TENANT_TIMEZONE_CONFIG_KEY = "tenant:config:timezone";

// The writes that can change it. Same coupling by name, to the `config` feature this time.
export const CONFIG_WRITE_SET_TYPE = "config:write:set";
export const CONFIG_WRITE_RESET_TYPE = "config:write:reset";
